// שומר שבת לבנייה של Cloudflare: מיום שישי 16:00 עד מוצאי שבת 20:00 (שעון ישראל) הבנייה נעצרת, ולכן שום דבר לא מתפרסם.
// דחיפה בזמן הזה לא תתפרסם; אחרי 20:00 במוצאי שבת מריצים את הבנייה שוב (או דוחפים שוב).
const parts = Object.fromEntries(
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(process.env.SHABBAT_GUARD_NOW ? new Date(process.env.SHABBAT_GUARD_NOW) : new Date())
    .map((p) => [p.type, p.value])
);
const minutes = Number(parts.hour) * 60 + Number(parts.minute);
const shabbat = (parts.weekday === "Fri" && minutes >= 16 * 60) || (parts.weekday === "Sat" && minutes < 20 * 60);
if (shabbat) {
  console.error(`שבת (${parts.weekday} ${parts.hour}:${parts.minute} שעון ישראל): לא מפרסמים עד מוצאי שבת 20:00.`);
  process.exit(1);
}
console.log(`שומר שבת: ${parts.weekday} ${parts.hour}:${parts.minute} שעון ישראל, אפשר לפרסם.`);
