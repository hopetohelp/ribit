const windowsReleaseBase = 'https://github.com/hopetohelp/ribit/releases/download/windows-v';
const legacyWindowsVersion = '0.2.2';
const windowsVersionPattern = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const windowsHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

// Windows release files are kept in the R2 bucket bound as INSTALLERS, under
// windows/<version>/<file>, so downloads keep working when the GitHub repository
// is private. A file that is not in the bucket yet still comes from the GitHub release.
const windowsObjectKey = (version, filename) => 'windows/' + version + '/' + filename;

async function windowsStore(request, url, env) {
  if (!downloadMethods.includes(request.method)) {
    return new Response(null, { status: 405, headers: { ...windowsHeaders, Allow: 'GET, HEAD' } });
  }
  const latest = await env.DOWNLOADS?.get('windows-latest');
  const version = typeof latest === 'string' && windowsVersionPattern.test(latest) ? latest : legacyWindowsVersion;
  const isLegacy = version === legacyWindowsVersion;

  if (url.pathname === '/api/windows/latest') {
    if (request.method === 'HEAD') return new Response(null, { headers: windowsHeaders });
    return Response.json({ versionName: version }, { headers: windowsHeaders });
  }

  if (url.pathname === '/updates/windows/latest.yml') {
    if (isLegacy) return new Response(null, { status: 404, headers: windowsHeaders });
    const stored = await windowsObject(request, env, windowsObjectKey(version, 'latest.yml'), {
      'Content-Type': 'text/yaml; charset=UTF-8'
    });
    return stored ?? new Response(null, {
      status: 302, headers: { ...windowsHeaders, Location: windowsReleaseBase + version + '/latest.yml' }
    });
  }

  const filename = isLegacy ? 'Ribit-Setup.exe' : 'Ribit-Setup-' + version + '.exe';
  const stored = await windowsObject(request, env, windowsObjectKey(version, filename), installerHeaders(filename));
  if (stored) {
    await countWindowsDownload(request, env, stored.status);
    return stored;
  }
  return downloadWindowsInstaller(request, env, windowsReleaseBase + version + '/' + filename, filename);
}

function installerHeaders(filename) {
  return {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="' + filename + '"'
  };
}

async function countWindowsDownload(request, env, status) {
  if (status === 200 && isDownload(request) && !request.headers.has('Range')) {
    await env.COUNTS.getByName('windows-downloads').total(true).catch(() => {});
  }
}

// Serves one object from the INSTALLERS bucket, with Range and If-Range support.
// Returns null when there is no bucket binding or the object is missing.
async function windowsObject(request, env, key, extraHeaders) {
  if (!env.INSTALLERS) return null;
  let object;
  try {
    object = await env.INSTALLERS.head(key);
  } catch (_) {
    return null;
  }
  if (!object) return null;

  const headers = new Headers({ ...windowsHeaders, ...extraHeaders });
  headers.set('Accept-Ranges', 'bytes');
  headers.set('ETag', object.httpEtag);
  headers.set('Last-Modified', object.uploaded.toUTCString());

  const range = request.headers.get('Range');
  const ifRange = request.headers.get('If-Range');
  const useRange = range !== null && (ifRange === null || ifRange === object.httpEtag);

  if (request.method === 'HEAD') {
    headers.set('Content-Length', String(object.size));
    return new Response(null, { status: 200, headers });
  }

  let body;
  try {
    body = await env.INSTALLERS.get(key, useRange ? { range: request.headers } : undefined);
  } catch (_) {
    if (useRange) {
      headers.set('Content-Range', 'bytes */' + object.size);
      return new Response(null, { status: 416, headers });
    }
    return new Response(null, { status: 502, headers });
  }
  if (!body) return null;

  const part = useRange ? body.range : undefined;
  if (part && typeof part.offset === 'number' && typeof part.length === 'number') {
    headers.set('Content-Range', 'bytes ' + part.offset + '-' + (part.offset + part.length - 1) + '/' + object.size);
    headers.set('Content-Length', String(part.length));
    return new Response(body.body, { status: 206, headers });
  }
  headers.set('Content-Length', String(object.size));
  return new Response(body.body, { status: 200, headers });
}

async function downloadWindowsInstaller(request, env, source, filename) {
  const upstreamHeaders = new Headers({ 'Accept-Encoding': 'identity' });
  for (const name of ['Range', 'If-Range']) {
    const value = request.headers.get(name);
    if (value !== null) upstreamHeaders.set(name, value);
  }

  let upstream;
  try {
    upstream = await fetch(source, { method: request.method, headers: upstreamHeaders, redirect: 'follow' });
  } catch (_) {
    return new Response(null, { status: 502, headers: windowsHeaders });
  }

  const headers = new Headers(windowsHeaders);
  for (const name of ['Accept-Ranges', 'Content-Range', 'ETag', 'Last-Modified']) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }

  if (![200, 206].includes(upstream.status)) {
    if (upstream.body) await upstream.body.cancel();
    return new Response(null, { status: upstream.status === 416 ? 416 : 502, headers });
  }

  for (const [name, value] of Object.entries(installerHeaders(filename))) headers.set(name, value);
  const size = upstream.headers.get('Content-Length');
  if (size && !upstream.headers.has('Content-Encoding')) headers.set('Content-Length', size);

  await countWindowsDownload(request, env, isDownload(request) && !request.headers.has('Range') ? 200 : upstream.status);
  return new Response(upstream.body, { status: upstream.status, headers });
}

async function windowsUpdateFile(request, pathname, env) {
  if (!downloadMethods.includes(request.method)) {
    return new Response(null, { status: 405, headers: { ...windowsHeaders, Allow: 'GET, HEAD' } });
  }
  const filename = pathname.slice('/updates/windows/'.length);
  const match = /^Ribit-Setup-([0-9.]+)\.exe(?:\.blockmap)?$/.exec(filename);
  if (!match || !windowsVersionPattern.test(match[1]) || match[1] === legacyWindowsVersion) {
    return new Response(null, { status: 404, headers: windowsHeaders });
  }
  const stored = await windowsObject(request, env, windowsObjectKey(match[1], filename), installerHeaders(filename));
  return stored ?? new Response(null, {
    status: 302, headers: { ...windowsHeaders, Location: windowsReleaseBase + match[1] + '/' + filename }
  });
}
