let initialPaintedPath: string | null = null;

export function setInitialPainted(path: string | undefined): void {
  initialPaintedPath = path ?? null;
}

export function consumeInitialPainted(path: string): boolean {
  if (initialPaintedPath !== path) return false;
  initialPaintedPath = null;
  return true;
}
