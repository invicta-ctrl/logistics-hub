let initialPaintedPath: string | null = null;

export function setInitialPainted(path: string | undefined): void {
  initialPaintedPath = path ?? null;
}

export function consumeInitialPainted(path: string): boolean {
  const shouldSkip = initialPaintedPath === path;
  initialPaintedPath = null;
  return shouldSkip;
}
