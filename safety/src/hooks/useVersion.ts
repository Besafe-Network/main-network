import { useEffect, useState } from 'react';

const FALLBACK_VERSION = 'v1.0.4-stable';

export function useVersion() {
  const [version, setVersion] = useState(FALLBACK_VERSION);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/version')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.label) setVersion(String(data.label));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return version;
}
