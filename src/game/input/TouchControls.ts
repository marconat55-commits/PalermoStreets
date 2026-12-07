import type { Input } from './Input';
import { touchDirection } from './touchDirection';

type Mode = 'menu' | 'game';

/** DOM controls translate gestures into logical actions only; world coordinates stay in Pixi. */
export class TouchControls {
  private readonly root = document.createElement('div');
  private readonly dock = document.createElement('div');
  private readonly toggle = document.createElement('button');
  private readonly knob = document.createElement('span');
  private readonly activePointers = new Map<number, HTMLElement>();
  private enabled = new URLSearchParams(location.search).get('touch') === '1'
    || window.matchMedia('(any-pointer: coarse)').matches;
  private mode: Mode = 'menu';
  private stickPointer: number | null = null;

  constructor(private readonly input: Input, private readonly onResize: () => void) {
    this.root.className = 'arcade-controls';
    this.root.setAttribute('aria-label', 'Comandi arcade');
    this.toggle.className = 'touch-toggle';
    this.toggle.type = 'button';
    this.toggle.addEventListener('click', () => {
      this.enabled = !this.enabled;
      this.releaseAll();
      this.refresh();
    });
    this.dock.className = 'touch-dock';
    this.root.append(this.toggle, this.dock);
    if (document.fullscreenEnabled) {
      const fullscreen = document.createElement('button');
      fullscreen.type = 'button';
      fullscreen.className = 'touch-fullscreen';
      fullscreen.textContent = 'Schermo intero';
      fullscreen.addEventListener('click', () => {
        const request = document.fullscreenElement
          ? document.exitFullscreen() : document.documentElement.requestFullscreen();
        void request.catch(() => { fullscreen.textContent = 'Schermo intero non disponibile'; });
      });
      document.addEventListener('fullscreenchange', () => {
        fullscreen.textContent = document.fullscreenElement ? 'Esci da schermo intero' : 'Schermo intero';
        this.releaseAll();
        this.onResize();
      });
      this.root.append(fullscreen);
    }
    document.body.append(this.root);
    window.addEventListener('blur', () => this.releaseAll());
    window.addEventListener('resize', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
    this.build();
    this.refresh();
  }

  private get landscapeWings(): boolean { return window.innerWidth >= 650 && window.innerHeight <= 500; }
  get bottomInset(): number { return this.enabled && !this.landscapeWings ? 148 : 0; }
  get sideInset(): number { return this.enabled && this.landscapeWings ? 264 : 0; }
  get topInset(): number { return 36; }

  setMode(mode: Mode): void {
    if (mode === this.mode) return;
    this.releaseAll();
    this.mode = mode;
    this.build();
  }

  private refresh(): void {
    this.dock.hidden = !this.enabled;
    this.toggle.textContent = this.enabled ? 'Nascondi comandi touch' : 'Mostra comandi touch';
    this.toggle.setAttribute('aria-expanded', String(this.enabled));
    this.onResize();
  }

  private releaseAll(): void {
    for (const [id, element] of this.activePointers) {
      if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
      element.classList.remove('is-held');
    }
    this.activePointers.clear();
    this.stickPointer = null;
    this.knob.style.transform = '';
    this.input.clearVirtual();
  }

  private button(label: string, codes: string[], className = ''): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `touch-button ${className}`;
    button.textContent = label;
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      this.activePointers.set(event.pointerId, button);
      button.classList.add('is-held');
      this.input.setVirtual(`touch:${event.pointerId}`, codes);
    });
    const release = (event: PointerEvent): void => {
      if (!this.activePointers.has(event.pointerId)) return;
      this.activePointers.delete(event.pointerId);
      this.input.setVirtual(`touch:${event.pointerId}`, []);
      if (![...this.activePointers.values()].includes(button)) button.classList.remove('is-held');
      if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
    };
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
    // Native keyboard activation remains usable for accessibility.
    button.addEventListener('click', (event) => {
      if (event.detail !== 0) return;
      this.input.setVirtual('touch:keyboard', codes);
      window.setTimeout(() => this.input.setVirtual('touch:keyboard', []), 80);
    });
    return button;
  }

  private build(): void {
    this.dock.replaceChildren();
    const stick = document.createElement('div');
    stick.className = 'touch-stick';
    stick.setAttribute('aria-label', 'Movimento in otto direzioni. Doppio tocco per correre.');
    const arrows = document.createElement('span');
    arrows.textContent = '↕  ↔';
    this.knob.className = 'touch-knob';
    stick.append(arrows, this.knob);
    const move = (event: PointerEvent): void => {
      if (event.pointerId !== this.stickPointer) return;
      const box = stick.getBoundingClientRect();
      const x = (event.clientX - box.left - box.width / 2) / (box.width / 2);
      const y = (event.clientY - box.top - box.height / 2) / (box.height / 2);
      const length = Math.max(1, Math.hypot(x, y));
      this.knob.style.transform = `translate(${x / length * 30}px, ${y / length * 30}px)`;
      this.input.setVirtual(`touch:${event.pointerId}`, touchDirection(x, y));
    };
    stick.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || this.stickPointer !== null) return;
      event.preventDefault();
      this.stickPointer = event.pointerId;
      this.activePointers.set(event.pointerId, stick);
      stick.setPointerCapture(event.pointerId);
      move(event);
    });
    stick.addEventListener('pointermove', move);
    const releaseStick = (event: PointerEvent): void => {
      if (event.pointerId !== this.stickPointer) return;
      this.stickPointer = null;
      this.activePointers.delete(event.pointerId);
      this.input.setVirtual(`touch:${event.pointerId}`, []);
      this.knob.style.transform = '';
      if (stick.hasPointerCapture(event.pointerId)) stick.releasePointerCapture(event.pointerId);
    };
    stick.addEventListener('pointerup', releaseStick);
    stick.addEventListener('pointercancel', releaseStick);
    stick.addEventListener('lostpointercapture', releaseStick);
    const actions = document.createElement('div');
    actions.className = 'touch-actions';
    const utility = document.createElement('div');
    utility.className = 'touch-utility';
    if (this.mode === 'game') {
      actions.append(
        this.button('A · ATTACCA', ['KeyJ'], 'touch-attack'),
        this.button('B · SALTA', ['KeyK'], 'touch-jump'),
        this.button('A+B · SPECIALE', ['KeyJ', 'KeyK'], 'touch-special'),
      );
      utility.append(this.button('Pausa', ['KeyP']), this.button('Riprova', ['KeyR']));
    } else {
      actions.append(this.button('CONFERMA', ['Enter'], 'touch-confirm'));
      const hint = document.createElement('span');
      hint.className = 'touch-hint';
      hint.textContent = 'Scegli con la leva, poi conferma';
      utility.append(hint);
    }
    utility.append(this.button('Titolo', ['Escape']));
    this.dock.append(stick, utility, actions);
  }
}
