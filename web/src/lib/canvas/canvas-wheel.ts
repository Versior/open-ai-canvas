/** Common discrete wheel steps, including Windows 100% / 125% / 150% / 175% / 200% display scaling. */
export function isDiscreteCanvasWheel(deltaY: number, deltaMode: number) {
    const amount = Math.abs(deltaY);
    if (!Number.isFinite(amount) || !amount) return false;
    if (deltaMode !== 0) return true;
    return amount >= 80 && [80, 96, 100, 120, 125, 150, 160, 180].some((step) => Math.abs(amount - Math.round(amount / step) * step) < 1);
}
