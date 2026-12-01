/**
 * Salinity of the monitored water in ‰ (ppt), from SITE_SALINITY_PPT.
 * 0 means fresh water. The Proteus probe has no salinity channel, so this is
 * a site setting, used by the NH₃-N and DO calculations. Read at call time so
 * it works after dotenv has loaded.
 */

let warnedBadSalinity = false;

export const getSiteSalinityPpt = (): number => {
  const raw = process.env.SITE_SALINITY_PPT;
  if (raw === undefined || raw.trim() === "") return 0;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 45) {
    if (!warnedBadSalinity) {
      warnedBadSalinity = true;
      console.warn(
        `⚠️ SITE_SALINITY_PPT="${raw}" is not a salinity between 0 and 45 ‰; using 0 (fresh water).`,
      );
    }
    return 0;
  }
  return value;
};
