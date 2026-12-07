import { Container, Graphics, Text, TextStyle } from 'pixi.js';
import type { Vec2 } from '../types';

interface TimedEffect {
  root: Container;
  life: number;
  total: number;
  vx?: number;
  vy?: number;
}

export class EffectsLayer {
  readonly root = new Container();
  private readonly effects: TimedEffect[] = [];
  private readonly damageStyle = new TextStyle({
    fontFamily: 'Arial Black, Arial, sans-serif',
    fontSize: 24,
    fontWeight: '900',
    fill: 0xffe2a1,
    stroke: { color: 0x2b1111, width: 4 },
  });

  hitSpark(position: Vec2, heavy: boolean): void {
    const g = new Graphics();
    const radius = heavy ? 22 : 14;
    const rayCount = heavy ? 12 : 8;
    g.circle(0, 0, radius * 1.35).stroke({ color: 0xff6c22, width: heavy ? 5 : 3, alpha: 0.78 });
    g.circle(0, 0, radius).fill({ color: heavy ? 0xffa51f : 0xffe0a0, alpha: 0.88 });
    g.circle(0, 0, radius * 0.48).fill({ color: 0xffffff, alpha: 0.95 });
    for (let i = 0; i < rayCount; i += 1) {
      const angle = (Math.PI * 2 * i) / rayCount;
      g.moveTo(Math.cos(angle) * radius * 0.8, Math.sin(angle) * radius * 0.8)
        .lineTo(Math.cos(angle) * radius * (heavy ? 2.15 : 1.8), Math.sin(angle) * radius * (heavy ? 2.15 : 1.8))
        .stroke({ color: 0xffd05a, width: heavy ? 4 : 3, alpha: 0.9 });
    }
    g.position.set(position.x, position.y);
    this.root.addChild(g);
    const life = heavy ? 0.19 : 0.15;
    this.effects.push({ root: g, life, total: life });
  }

  impactStreak(position: Vec2, facing: -1 | 1, heavy: boolean): void {
    const streak = new Graphics();
    const reach = heavy ? 92 : 62;
    streak.moveTo(-facing * reach, -21)
      .lineTo(facing * 12, -6)
      .lineTo(-facing * reach * 0.65, -2)
      .closePath()
      .fill({ color: 0x47d6df, alpha: 0.86 });
    streak.moveTo(-facing * reach * 0.76, 11)
      .lineTo(facing * 21, 7)
      .lineTo(-facing * reach * 0.55, 22)
      .closePath()
      .fill({ color: 0xffc044, alpha: 0.84 });
    if (heavy) {
      streak.moveTo(-facing * 40, -36)
        .lineTo(facing * 45, -14)
        .lineTo(-facing * 15, -20)
        .closePath()
        .fill({ color: 0xffec94, alpha: 0.72 });
    }
    streak.position.set(position.x, position.y);
    this.root.addChild(streak);
    this.effects.push({ root: streak, life: heavy ? 0.24 : 0.17, total: heavy ? 0.24 : 0.17 });
  }

  footstep(position: Vec2, facing: -1 | 1, running: boolean, heavy: boolean): void {
    const step = new Graphics();
    const width = running ? 31 : heavy ? 25 : 20;
    step.ellipse(0, 0, width, running ? 6 : 4)
      .fill({ color: 0xe6c79c, alpha: running ? 0.34 : 0.22 });
    step.moveTo(-facing * width * 1.65, -2)
      .lineTo(-facing * width * 0.4, -2)
      .stroke({ color: 0xffdca9, width: running ? 3 : 2, alpha: running ? 0.58 : 0.36 });
    for (let i = 0; i < (running ? 3 : 2); i += 1) {
      step.circle(-facing * (9 + i * 12), -5 - (i % 2) * 5, running ? 4 : 3)
        .fill({ color: 0xeed8b2, alpha: 0.52 });
    }
    step.position.set(position.x, position.y - 2);
    this.root.addChild(step);
    this.effects.push({ root: step, life: running ? 0.19 : 0.15, total: running ? 0.19 : 0.15, vx: -facing * 18, vy: -11 });
  }

  damageText(position: Vec2, damage: number, heavy: boolean): void {
    const text = new Text({ text: `${damage}`, style: this.damageStyle });
    text.anchor.set(0.5);
    text.scale.set(heavy ? 1.15 : 1);
    text.position.set(position.x, position.y - 24);
    this.root.addChild(text);
    this.effects.push({ root: text, life: 0.62, total: 0.62, vx: (Math.random() - 0.5) * 28, vy: -48 });
  }

  landingDust(position: Vec2, heavy: boolean): void {
    const dust = new Graphics();
    const width = heavy ? 58 : 42;
    dust.ellipse(0, 0, width, heavy ? 10 : 7).fill({ color: 0xd9b98a, alpha: 0.34 });
    for (let index = 0; index < 7; index += 1) {
      const x = (index - 3) * (heavy ? 15 : 11);
      const radius = (index % 2 === 0 ? 6 : 4) * (heavy ? 1.2 : 1);
      dust.circle(x, -4 - (index % 3) * 3, radius).fill({ color: 0xe8cfaa, alpha: 0.42 });
    }
    dust.position.set(position.x, position.y);
    this.root.addChild(dust);
    this.effects.push({ root: dust, life: 0.24, total: 0.24, vy: -18 });
  }

  fireRush(position: Vec2, facing: -1 | 1, impact = false): void {
    const flame = new Graphics();
    const length = impact ? 92 : 66;
    const direction = facing;
    flame
      .ellipse(direction * length * 0.18, 0, length * 0.56, impact ? 27 : 19)
      .fill({ color: 0xff5414, alpha: 0.78 });
    flame
      .ellipse(direction * length * 0.34, 0, length * 0.34, impact ? 18 : 12)
      .fill({ color: 0xffb21c, alpha: 0.92 });
    flame
      .moveTo(-direction * 8, -8)
      .lineTo(-direction * length * 0.72, 0)
      .lineTo(-direction * 8, 8)
      .closePath()
      .fill({ color: 0xff7817, alpha: 0.74 });
    flame.circle(direction * length * 0.36, 0, impact ? 9 : 6).fill({ color: 0xfff0a0, alpha: 0.96 });
    flame.position.set(position.x, position.y);
    this.root.addChild(flame);
    this.effects.push({
      root: flame,
      life: impact ? 0.24 : 0.16,
      total: impact ? 0.24 : 0.16,
      vx: -direction * (impact ? 42 : 92),
      vy: impact ? -12 : 0,
    });
  }

  update(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i -= 1) {
      const effect = this.effects[i]!;
      effect.life -= dt;
      effect.root.x += (effect.vx ?? 0) * dt;
      effect.root.y += (effect.vy ?? 0) * dt;
      effect.root.alpha = Math.max(0, effect.life / effect.total);
      if (effect.life <= 0) {
        effect.root.destroy({ children: true });
        this.effects.splice(i, 1);
      }
    }
  }

  clear(): void {
    for (const effect of this.effects) effect.root.destroy({ children: true });
    this.effects.length = 0;
  }
}
