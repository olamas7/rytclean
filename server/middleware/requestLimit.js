// Process-local IP throttling complements persistent account/challenge limits.
module.exports = function requestLimit(max, windowMs) {
  const buckets = new Map();
  return (req, res, next) => {
    const now = Date.now();
    for (const [key, bucket] of buckets) if (bucket.until <= now) buckets.delete(key);
    const key = req.ip; const bucket = buckets.get(key) || { until: now + windowMs, count: 0 };
    bucket.count += 1; buckets.set(key, bucket);
    if (bucket.count > max || buckets.size > 10000) return res.status(429).json({ code: 2, message: 'Too many attempts. Please wait before trying again.' });
    next();
  };
};
