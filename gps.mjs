// Average several fixes, weighting each one by the inverse of its variance.
export function averageFixes(fixes) {
  let weight = 0, lat = 0, lon = 0, altWeight = 0, alt = 0;
  for (const {latitude, longitude, accuracy, altitude, altitudeAccuracy} of fixes) {
    const w = 1 / Math.max(accuracy, 1) ** 2;
    weight += w; lat += latitude * w; lon += longitude * w;
    if (Number.isFinite(altitude)) {
      const wa = 1 / Math.max(altitudeAccuracy || accuracy, 1) ** 2;
      altWeight += wa; alt += altitude * wa;
    }
  }
  const best = Math.min(...fixes.map(fix => fix.accuracy));
  const withAltitude = fixes.filter(fix => Number.isFinite(fix.altitude));
  return {
    lat: lat / weight, lon: lon / weight, accuracy: best,
    altitude: altWeight ? alt / altWeight : null,
    altitudeAccuracy: withAltitude.length ? Math.min(...withAltitude.map(fix => fix.altitudeAccuracy || fix.accuracy)) : null,
    samples: fixes.length,
  };
}
