export class Input {
  private readonly held = new Set<string>();
  private readonly pressed = new Set<string>();
  private readonly virtual = new Map<string, Set<string>>();
  private readonly virtualPulse = new Set<string>();

  constructor() {
    window.addEventListener('keydown', (event) => {
      const code = event.code;
      if (!this.held.has(code)) this.pressed.add(code);
      this.held.add(code);
      if (['KeyA', 'KeyD', 'KeyW', 'KeyS', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) {
        event.preventDefault();
      }
    });
    window.addEventListener('keyup', (event) => this.held.delete(event.code));
    window.addEventListener('blur', () => {
      this.reset();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.reset();
    });
  }

  isDown(...codes: string[]): boolean {
    return codes.some((code) => this.down(code) || this.down(movementAlias(code)));
  }

  private down(code: string): boolean {
    return this.held.has(code) || this.virtualPulse.has(code) || [...this.virtual.values()].some((keys) => keys.has(code));
  }

  /** Each pointer owns its keys, so releasing one finger cannot release another. */
  setVirtual(source: string, codes: readonly string[]): void {
    const previous = this.virtual.get(source) ?? new Set<string>();
    for (const code of codes) {
      if (!previous.has(code) && !this.down(code)) this.pressed.add(code);
      this.virtualPulse.add(code);
    }
    if (codes.length) this.virtual.set(source, new Set(codes));
    else this.virtual.delete(source);
  }

  clearVirtual(): void {
    this.virtual.clear();
    this.virtualPulse.clear();
    this.pressed.clear();
  }

  reset(): void {
    this.held.clear();
    this.clearVirtual();
  }

  wasPressed(...codes: string[]): boolean {
    return codes.some((code) => this.pressed.has(code) || this.pressed.has(movementAlias(code)));
  }

  endFrame(): void {
    this.pressed.clear();
    this.virtualPulse.clear();
  }
}

export function movementAlias(code: string): string {
  switch (code) {
    case 'KeyA': return 'ArrowLeft';
    case 'KeyD': return 'ArrowRight';
    case 'KeyW': return 'ArrowUp';
    case 'KeyS': return 'ArrowDown';
    default: return code;
  }
}
