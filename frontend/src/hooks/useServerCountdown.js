import { useEffect, useState } from "react";

export function useServerCountdown(expiresAtEpoch) {
  const computeRemaining = () => {
    if (!expiresAtEpoch) return 0;
    return Math.max(0, Number(expiresAtEpoch) - Math.floor(Date.now() / 1000));
  };

  const [remainingSec, setRemainingSec] = useState(computeRemaining);

  useEffect(() => {
    setRemainingSec(computeRemaining());
    if (!expiresAtEpoch) return undefined;

    const timer = setInterval(() => {
      setRemainingSec(computeRemaining());
    }, 1000);

    return () => clearInterval(timer);
  }, [expiresAtEpoch]);

  return remainingSec;
}

export function formatCountdown(seconds) {
  const sec = Math.max(0, Number(seconds || 0));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
