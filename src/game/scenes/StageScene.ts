import { Container, Graphics, Sprite, Text, TextStyle, type Texture } from 'pixi.js';
import type { Scene } from './Scene';
import type { Input } from '../input/Input';
import type { AssetCatalog } from '../assets/AssetCatalog';
import type { BackgroundLayerData, CharacterProfile, ModuleData, RuntimeStageEntry, StageData, StageItemCatalog, StageItemDefinition, Vec2, WaveData } from '../types';
import { Player } from '../entities/Player';
import { Enemy } from '../entities/Enemy';
import { EffectsLayer } from '../effects/EffectsLayer';
import { EnemyHudLayer } from '../ui/EnemyHudLayer';
import { Hud } from '../ui/Hud';
import { EXIT_TRIGGER_TOLERANCE, EXIT_X, LOGICAL_HEIGHT, LOGICAL_WIDTH, MODULE_ENTRY_LOCK, MODULE_FADE_SECONDS, PLAYER_START } from '../config';
import { preventCrossings, resolveEnemyAttack, resolvePlayerAttack, separateActors } from '../combat/combat';
import { cameraTargetForPlayer, resolveCameraBounds, smoothCamera, type HorizontalCameraBounds } from '../stage/camera';
import { resolveArcadeAction, resolveGrabAction } from '../input/arcadeControls';
import { SPIN_SPECIAL } from '../combat/attacks';
import { thrownBodyCrosses } from '../combat/throwCollision';
import { resolveWalkBand, sampleWalkBand } from '../stage/walkBand';
import { StageAmbientLayer } from '../stage/StageAmbientLayer';
import { collectAmbientAssets } from '../stage/ambientAssets';
import { moduleCharacterScale } from '../stage/moduleCharacterScale';
import { resolveEncounterBounds, resolveWaveEntry } from '../stage/waveEntry';
import { planWaveCharacters, waveCharacterIds } from '../stage/waveRoster';
import { loadStageItems } from '../data/loadData';
import { collectModuleItemAssets, collectModulePrimaryItemAssets, selectDropItem } from '../stage/moduleItems';
import { WorldObject } from '../objects/WorldObject';
import { ImpactAudio, playerImpactCue } from '../audio/ImpactAudio';
import { crossedFootContact } from '../animation/footsteps';

import { isPickupKind, itemWithinRange, resolveItemInteraction } from '../objects/itemRules';
import { rectsIntersect } from '../../utils/math';
import {
  COMBO_GRAB_RANGE,
  COMBO_GRAB_WINDOW_SECONDS,
  isForwardHeld,
  selectGrabCandidate,
} from '../combat/grabAssist';

const MELEE_SWING_SECONDS = 0.28;
const MELEE_IMPACT_SECONDS = 0.14;
function authoredLayers(module: ModuleData): BackgroundLayerData[] {
  const enabled = module.background_layers?.filter((layer) => layer.enabled !== false);
  return enabled?.length
    ? enabled
    : [{ src: module.background, parallax: 1, plane: 'main' }];
}

export class StageScene implements Scene {
  readonly root = new Container();
  private readonly backgroundLayers = new Container();
  private readonly foregroundLayers = new Container();
  private readonly backgroundLift = new Graphics();
  private readonly ambientLayer = new StageAmbientLayer();
  private readonly world = new Container();
  private readonly ground = new Graphics();
  private readonly actors = new Container();
  private readonly warningGraphics = new Graphics();
  private readonly enemyHud = new EnemyHudLayer();
  private readonly effects = new EffectsLayer();
  private readonly impactAudio = new ImpactAudio();
  private readonly screen = new Container();
  private readonly impactFlash = new Graphics();
  private readonly hud: Hud;
  private readonly messagePanel = new Graphics();
  private readonly messageText = new Text({
    text: '',
    style: new TextStyle({ fontFamily: 'Arial, sans-serif', fontSize: 28, fontWeight: '700', fill: 0xfff5e1, align: 'center' }),
  });
  private readonly clearText = new Text({
    text: '',
    style: new TextStyle({ fontFamily: 'Bangers, Arial Black, Arial, sans-serif', fontSize: 25, fill: 0xffefb0, stroke: { color: 0x4b1016, width: 4 }, letterSpacing: 2 }),
  });
  private readonly exitGraphics = new Graphics();
  private readonly overlay = new Graphics();
  private readonly overlayTitle = new Text({
    text: '',
    style: new TextStyle({ fontFamily: 'Arial Black, Arial, sans-serif', fontSize: 44, fontWeight: '900', fill: 0xffbc2d }),
  });
  private readonly overlaySubtitle = new Text({
    text: '',
    style: new TextStyle({ fontFamily: 'Arial, sans-serif', fontSize: 22, fill: 0xeee6da }),
  });
  private readonly fade = new Graphics();
  private readonly debug = new Graphics();
  private readonly stageCard = new Container();
  private readonly stageCardPanel = new Graphics();
  private readonly stageCardNumber = new Text({
    text: 'STAGE 1',
    style: new TextStyle({ fontFamily: 'Arial Black, Arial, sans-serif', fontSize: 24, fontWeight: '900', fill: 0x38dce8, letterSpacing: 6 }),
  });
  private readonly stageCardName = new Text({
    text: 'THE ZEN',
    style: new TextStyle({
      fontFamily: 'Impact, Haettenschweiler, Arial Black, sans-serif', fontSize: 76, fontWeight: '900', fontStyle: 'italic',
      fill: 0xffb728, stroke: { color: 0x64162a, width: 7 }, letterSpacing: 4,
    }),
  });
  private readonly stageCardSubtitle = new Text({
    text: '',
    style: new TextStyle({ fontFamily: 'Arial Black, Arial, sans-serif', fontSize: 16, fontWeight: '900', fill: 0xf5f7ff, letterSpacing: 4 }),
  });

  private readonly modules: ModuleData[];
  private readonly backgroundTextures: Array<Texture[] | null>;
  private readonly ambientTextures: Array<Map<string, Texture> | null>;
  private readonly catalog: AssetCatalog;
  private readonly defaultEnemyId: string;
  private readonly playerId: string;
  private readonly loadedCharacterIds = new Set<string>();
  private readonly moduleLoads = new Map<number, Promise<void>>();
  readonly player: Player;
  private enemies: Enemy[] = [];

  private moduleIndex = 0;
  private currentModule!: ModuleData;
  private waveData: WaveData[] = [];
  private waveIndex = -1;
  private nextWaveTimer = 0.70;
  private waveLoadPending = false;
  private waveSpawnCursor = 0;
  private plannedWaveCharacters: string[] = [];
  private reinforcementTimer = 0;
  private encounterCameraX: number | null = null;
  private moduleClear = false;
  private clearTimer = 0;
  private exitX = EXIT_X;
  private entryLock = MODULE_ENTRY_LOCK;
  private checkpointModule = 0;

  private hitStop = 0;
  private screenShake = 0;
  private impactFlashTimer = 0;
  private impactFlashStrength = 0;
  private enemyAttackLock = 0;
  private message = '';
  private messageTimer = 0;
  private stageComplete = false;
  private paused = false;
  private debugDraw = false;
  private elapsed = 0;
  private transitionPhase: 'in' | 'out' | null = 'in';
  private transitionAlpha = 255;
  private transitionTarget = 0;
  private transitionLoading = false;
  private stageIntroTimer = 0;
  private stageIntroShown = false;
  private preloadTriggeredForModule = -1;
  private backgroundSprites: Array<{
    sprite: Sprite;
    layer: BackgroundLayerData;
    baseX: number;
    baseY: number;
    revealMask?: Graphics;
  }> = [];
  private worldWidth = LOGICAL_WIDTH;
  private playfieldTop: number = 565;
  private playfieldBottom: number = 684;
  private cameraX = 0;
  private cameraBounds: HorizontalCameraBounds = { min: 0, max: 0 };
  private shakeOffset: Vec2 = { x: 0, y: 0 };
  private specialFxTimer = 0;
  private comboGrabTargetId: number | null = null;
  private comboGrabTimer = 0;
  private readonly itemDefinitions: Map<string, StageItemDefinition>;
  private readonly itemTextures: Map<string, Texture>;
  private worldObjects: WorldObject[] = [];
  private heldObject: WorldObject | null = null;
  private meleeStrikeTimer = 0;
  private meleeSwingTimer = 0;
  private meleeStrikeResolved = true;
  private readonly breakableHits = new Set<WorldObject>();
  private readonly completedBreakableGroups = new Set<string>();
  private breakableAttack: Player['currentAttack'] = null;
  private breakableAttackElapsed = 0;

  static async create(
    catalog: AssetCatalog,
    stageData: StageData,
    stageEntry: RuntimeStageEntry,
    playerId: string,
    defaultEnemyId: string,
    startModuleIndex = 0,
  ): Promise<StageScene> {
    const firstModule = stageData.modules[startModuleIndex];
    if (!firstModule) throw new Error('Stage senza moduli');
    const firstCharacters = new Set<string>([playerId]);
    const firstWave = firstModule.waves?.[0];
    if (firstWave) {
      for (const characterId of waveCharacterIds(firstWave, defaultEnemyId)) firstCharacters.add(characterId);
    }
    const itemCatalog = await loadStageItems(stageEntry);
    const firstItemAssets = collectModulePrimaryItemAssets(firstModule, itemCatalog.items);
    const firstAmbientAssets = collectAmbientAssets(firstModule);
    const [firstBackgrounds, , itemTextureList, ambientTextureList] = await Promise.all([
      Promise.all(authoredLayers(firstModule).map((layer) => catalog.loadBackground(layer.src))),
      Promise.all([...firstCharacters].map((id) => catalog.ensureCharacter(id))),
      Promise.all(firstItemAssets.map((asset) => catalog.loadBackground(asset))),
      Promise.all(firstAmbientAssets.map((asset) => catalog.loadBackground(asset))),
    ]);
    const backgrounds = Array<Texture[] | null>(stageData.modules.length).fill(null);
    backgrounds[startModuleIndex] = firstBackgrounds;
    const ambientTextures = Array<Map<string, Texture> | null>(stageData.modules.length).fill(null);
    ambientTextures[startModuleIndex] = new Map(firstAmbientAssets.map((asset, index) => [asset, ambientTextureList[index]!]));
    const scene = new StageScene(
      catalog,
      stageData,
      backgrounds,
      ambientTextures,
      playerId,
      defaultEnemyId,
      itemCatalog,
      new Map(firstItemAssets.map((asset, index) => [asset, itemTextureList[index]!])),
      startModuleIndex,
    );
    scene.preloadCurrentModuleExtras(startModuleIndex);
    return scene;
  }

  private constructor(
    catalog: AssetCatalog,
    stageData: StageData,
    backgrounds: Array<Texture[] | null>,
    ambientTextures: Array<Map<string, Texture> | null>,
    playerId: string,
    defaultEnemyId: string,
    itemCatalog: StageItemCatalog,
    itemTextures: Map<string, Texture>,
    startModuleIndex: number,
  ) {
    this.catalog = catalog;
    const playerProfile = this.catalog.getProfile(playerId);
    this.hud = new Hud(playerProfile.display_name);
    this.defaultEnemyId = defaultEnemyId;
    this.playerId = playerId;
    this.loadedCharacterIds.add(playerId);
    for (const module of stageData.modules) {
      for (const wave of module.waves ?? []) {
        for (const characterId of waveCharacterIds(wave, defaultEnemyId)) this.loadedCharacterIds.add(characterId);
      }
    }
    this.modules = stageData.modules;
    this.backgroundTextures = backgrounds;
    this.ambientTextures = ambientTextures;
    this.itemDefinitions = new Map(itemCatalog.items.map((item) => [item.id, item]));
    this.itemTextures = itemTextures;
    const [stageNumber, stageName] = stageData.stage_name.split(/\s+—\s+/, 2);
    this.stageCardNumber.text = stageNumber ?? 'STAGE';
    this.stageCardName.text = stageNumber === 'STAGE 1' && stageName === 'ZEN' ? 'THE ZEN' : (stageName ?? stageData.stage_name);
    this.stageCardSubtitle.text = stageData.stage_subtitle ?? '';
    this.actors.sortableChildren = true;
    this.world.sortableChildren = true;
    this.root.sortableChildren = true;
    this.backgroundLayers.sortableChildren = true;
    this.foregroundLayers.sortableChildren = true;
    this.backgroundLayers.zIndex = -1000;
    this.ambientLayer.root.zIndex = -750;
    this.backgroundLift.zIndex = -500;
    this.world.zIndex = 0;
    this.foregroundLayers.zIndex = 1000;
    this.screen.zIndex = 2000;

    this.ground.zIndex = 0;
    this.actors.zIndex = 10;
    this.warningGraphics.zIndex = 8500;
    this.effects.root.zIndex = 9000;

    this.debug.zIndex = 9500;
    this.world.addChild(this.ground, this.actors, this.warningGraphics, this.effects.root, this.debug);
    this.backgroundLift.rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT).fill({ color: 0xfff0d4, alpha: 0.035 });
    this.root.addChild(this.backgroundLayers, this.ambientLayer.root, this.backgroundLift, this.world, this.foregroundLayers, this.screen);

    this.stageCardPanel
      .rect(0, 0, LOGICAL_WIDTH, 198).fill({ color: 0x050915, alpha: 0.92 })
      .rect(0, 0, LOGICAL_WIDTH, 7).fill(0x2adce9)
      .rect(0, 191, LOGICAL_WIDTH, 7).fill(0xffa923)
      .moveTo(0, 198).lineTo(250, 198).lineTo(358, 232).lineTo(0, 232).fill({ color: 0xe94935, alpha: 0.92 })
      .moveTo(LOGICAL_WIDTH, 198).lineTo(1030, 198).lineTo(922, 232).lineTo(LOGICAL_WIDTH, 232).fill({ color: 0x23cedd, alpha: 0.92 });
    this.stageCardNumber.anchor.set(0.5);
    this.stageCardNumber.position.set(640, 45);
    this.stageCardName.anchor.set(0.5);
    this.stageCardName.position.set(640, 113);
    this.stageCardSubtitle.anchor.set(0.5);
    this.stageCardSubtitle.position.set(640, 169);
    this.stageCard.addChild(this.stageCardPanel, this.stageCardNumber, this.stageCardName, this.stageCardSubtitle);
    this.stageCard.position.y = 246;
    this.stageCard.visible = false;

    this.screen.addChild(
      this.impactFlash, this.hud.root, this.enemyHud.root, this.exitGraphics, this.messagePanel, this.messageText, this.clearText,
      this.overlay, this.overlayTitle, this.overlaySubtitle, this.fade, this.stageCard,
    );
    this.messageText.anchor.set(0.5);
    this.messageText.position.set(640, 122);
    this.clearText.anchor.set(0.5);
    this.clearText.position.set(640, 98);
    this.overlayTitle.anchor.set(0.5);
    this.overlayTitle.position.set(640, 320);
    this.overlaySubtitle.anchor.set(0.5);
    this.overlaySubtitle.position.set(640, 378);

    const tuning = playerProfile.gameplay.player ?? {};
    this.player = new Player(
      this.catalog.getBank(playerId),
      { ...PLAYER_START },
      tuning.max_health ?? 120,
      tuning.move_speed ?? 285,
      tuning.depth_speed ?? 205,
      moduleCharacterScale(this.modules[startModuleIndex]!),
      tuning.combo_variants ?? [],
    );
    this.actors.addChild(this.player.root);
    this.enterModule(startModuleIndex, false);
  }

  private ensureModuleLoaded(index: number): Promise<void> {
    if (this.backgroundTextures[index]) return Promise.resolve();
    const pending = this.moduleLoads.get(index);
    if (pending) return pending;
    const module = this.modules[index];
    if (!module) return Promise.reject(new Error(`Modulo non valido: ${index}`));
    const characterIds = new Set<string>();
    for (const wave of module.waves ?? []) {
      for (const characterId of waveCharacterIds(wave, this.defaultEnemyId)) characterIds.add(characterId);
    }
    const activeItemAssets = collectModuleItemAssets(module, [...this.itemDefinitions.values()]);
    const ambientAssets = collectAmbientAssets(module);
    const loading = Promise.all([
      Promise.all(authoredLayers(module).map((layer) => this.catalog.loadBackground(layer.src))),
      Promise.all([...characterIds].map((id) => this.catalog.ensureCharacter(id))),
      Promise.all(activeItemAssets.map((asset) => this.catalog.loadBackground(asset))),
      Promise.all(ambientAssets.map((asset) => this.catalog.loadBackground(asset))),
    ]).then(([backgrounds, , itemTextures, ambientTextureList]) => {
      this.backgroundTextures[index] = backgrounds;
      this.ambientTextures[index] = new Map(ambientAssets.map((asset, assetIndex) => [asset, ambientTextureList[assetIndex]!]));
      activeItemAssets.forEach((asset, itemIndex) => this.itemTextures.set(asset, itemTextures[itemIndex]!));
    }).finally(() => {
      this.moduleLoads.delete(index);
    });
    this.moduleLoads.set(index, loading);
    return loading;
  }

  private preloadCurrentModuleExtras(index: number): void {
    const module = this.modules[index];
    if (!module) return;
    const characterIds = new Set<string>();
    for (const wave of module.waves ?? []) {
      for (const characterId of waveCharacterIds(wave, this.defaultEnemyId)) characterIds.add(characterId);
    }
    const itemAssets = collectModuleItemAssets(module, [...this.itemDefinitions.values()])
      .filter((asset) => !this.itemTextures.has(asset));
    void Promise.all([
      Promise.all([...characterIds].map((id) => this.catalog.ensureCharacter(id))),
      Promise.all(itemAssets.map((asset) => this.catalog.loadBackground(asset))),
    ]).then(([, textures]) => {
      itemAssets.forEach((asset, itemIndex) => this.itemTextures.set(asset, textures[itemIndex]!));
      if (this.moduleIndex !== index) return;
      for (const object of this.worldObjects) {
        object.setSupplementalTextures({
          damaged: object.definition.damaged_asset ? this.itemTextures.get(object.definition.damaged_asset) : undefined,
          broken: object.definition.broken_asset ? this.itemTextures.get(object.definition.broken_asset) : undefined,
          debris: object.definition.debris_asset ? this.itemTextures.get(object.definition.debris_asset) : undefined,
        });
      }
    }).catch((error) => console.warn(`${module.id}: preload risorse secondarie fallito`, error));
  }

  private preloadNextModule(): void {
    if (this.preloadTriggeredForModule === this.moduleIndex) return;
    this.preloadTriggeredForModule = this.moduleIndex;
    const nextIndex = this.moduleIndex + 1;
    if (nextIndex >= this.modules.length) return;
    void this.ensureModuleLoaded(nextIndex).catch((error) => {
      console.warn(`Precaricamento modulo ${nextIndex + 1} fallito`, error);
    });
  }

  get wantsMenu(): boolean {
    return false;
  }

  private configureBackgroundLayers(module: ModuleData, textures: Texture[]): void {
    for (const item of this.backgroundSprites) {
      item.sprite.destroy();
      item.revealMask?.destroy();
    }
    this.backgroundSprites = [];
    this.backgroundLayers.removeChildren();
    this.foregroundLayers.removeChildren();
    const layers = authoredLayers(module);
    for (let index = 0; index < layers.length; index += 1) {
      const layer = layers[index]!;
      const texture = textures[index];
      if (!texture) throw new Error(`${module.id}: texture layer ${index + 1} mancante`);
      const sprite = new Sprite(texture);
      sprite.anchor.set(0, 0);
      sprite.width = layer.width ?? this.worldWidth;
      sprite.height = layer.height ?? LOGICAL_HEIGHT;
      if (layer.flip_x) sprite.scale.x *= -1;
      // Opaque MAIN art cannot reveal a layer behind it. A masked FAR layer is therefore
      // composited above MAIN, but only inside its conservative open-sky polygons.
      sprite.zIndex = layer.reveal_polygons?.length ? layers.length + index : index;
      const baseX = layer.x ?? 0;
      const baseY = layer.y ?? 0;
      sprite.position.set(baseX, baseY);
      const target = layer.plane === 'foreground' ? this.foregroundLayers : this.backgroundLayers;
      target.addChild(sprite);
      let revealMask: Graphics | undefined;
      if (layer.reveal_polygons?.length) {
        revealMask = new Graphics();
        for (const polygon of layer.reveal_polygons) {
          const [first, ...rest] = polygon;
          if (!first || rest.length < 2) continue;
          revealMask.moveTo(first[0], first[1]);
          for (const point of rest) revealMask.lineTo(point[0], point[1]);
          revealMask.closePath().fill(0xffffff);
        }
        target.addChild(revealMask);
        revealMask.zIndex = sprite.zIndex;
        sprite.mask = revealMask;
      }
      this.backgroundSprites.push({ sprite, layer, baseX, baseY, revealMask });
    }
  }

  private updateCamera(dt: number): void {
    const target = this.encounterCameraX
      ?? cameraTargetForPlayer(this.cameraX, this.player.position.x, LOGICAL_WIDTH, this.cameraBounds);
    this.cameraX = smoothCamera(this.cameraX, target, dt);
    if (Math.abs(this.cameraX - target) < 0.05) this.cameraX = target;
    this.world.position.set(-this.cameraX + this.shakeOffset.x, this.shakeOffset.y);
    for (const { sprite, layer, baseX, baseY, revealMask } of this.backgroundSprites) {
      const parallax = Math.max(0, layer.parallax);
      sprite.position.set(baseX - this.cameraX * parallax + this.shakeOffset.x * Math.min(1, parallax), baseY + this.shakeOffset.y * Math.min(1, parallax));
      revealMask?.position.set(-this.cameraX + this.shakeOffset.x, this.shakeOffset.y);
    }
  }

  private enterModule(index: number, preservePlayer: boolean): void {
    const previousIndex = this.moduleIndex;
    this.moduleIndex = index;
    this.checkpointModule = index;
    this.currentModule = this.modules[index]!;
    const backgrounds = this.backgroundTextures[index];
    if (!backgrounds) throw new Error(`Background non caricato per il modulo ${index + 1}`);
    this.worldWidth = Math.max(LOGICAL_WIDTH, this.currentModule.world_width ?? LOGICAL_WIDTH);
    [this.playfieldTop, this.playfieldBottom] = this.currentModule.playfield_y ?? [565, 684];
    this.cameraBounds = resolveCameraBounds(this.worldWidth, LOGICAL_WIDTH, this.currentModule.camera_bounds);
    this.cameraX = this.cameraBounds.min;
    this.shakeOffset = { x: 0, y: 0 };
    this.configureBackgroundLayers(this.currentModule, backgrounds);
    this.ambientLayer.configure(this.currentModule.ambient ?? [], this.ambientTextures[index] ?? new Map());
    if (preservePlayer && previousIndex !== index) this.releaseModuleAssets(previousIndex);
    this.waveData = this.currentModule.waves ?? [];
    this.waveIndex = -1;
    this.nextWaveTimer = 0.08;
    this.waveLoadPending = false;
    this.waveSpawnCursor = 0;
    this.plannedWaveCharacters = [];
    this.reinforcementTimer = 0;
    this.encounterCameraX = null;
    this.moduleClear = false;
    this.clearTimer = 0;
    this.exitX = this.currentModule.exit_x ?? EXIT_X;
    this.entryLock = MODULE_ENTRY_LOCK;

    for (const enemy of this.enemies) {
      this.enemyHud.removeActor(enemy.actorId);
      enemy.destroy();
    }
    this.enemies = [];
    this.effects.clear();
    this.enemyAttackLock = 0;
    this.hitStop = 0;
    this.screenShake = 0;

    const entry = this.currentModule.entry ?? [PLAYER_START.x, PLAYER_START.y];
    this.player.position.x = entry[0];
    this.player.position.y = entry[1];
    this.player.velocity = { x: 0, y: 0 };
    this.player.currentAttack = null;
    this.player.queuedAttack = null;
    this.player.attackHits.clear();
    this.player.comboCounter = 0;
    this.player.comboDisplayTimer = 0;
    this.player.dead = false;
    this.player.removeReady = false;
    this.player.invulnerable = 0.32;
    this.player.releaseGrab();
    this.player.elevation = 0;
    this.player.alpha255 = 255;
    this.player.setVisualScale(moduleCharacterScale(this.currentModule));
    this.player.beginState('idle', 'idle');
    this.player.setPlayfieldBounds(45, this.worldWidth - 45, this.playfieldTop, this.playfieldBottom);
    this.player.setPlayfieldProfile((worldX) => resolveWalkBand(
      this.currentModule,
      worldX,
      [this.playfieldTop, this.playfieldBottom],
    ));
    if (preservePlayer) {
      this.player.health = Math.min(this.player.maxHealth, this.player.health + (this.currentModule.heal ?? 0));
    } else {
      this.player.health = this.player.maxHealth;
      this.player.fury = 0;
    }
    this.player.syncVisual(true);
    this.spawnModuleItems();
    this.updateCamera(1);

    if (index === 0 && !preservePlayer && !this.stageIntroShown) {
      this.stageIntroTimer = 3.2;
      this.stageIntroShown = true;
    }

    this.message = `${this.currentModule.id} — ${this.currentModule.name.toUpperCase()}`;
    this.messageTimer = 2;
  }

  private releaseModuleAssets(index: number): void {
    const module = this.modules[index];
    if (!module) return;
    const retained = new Set(authoredLayers(this.currentModule).map((layer) => layer.src));
    const retainedAmbient = new Set(collectAmbientAssets(this.currentModule));
    this.backgroundTextures[index] = null;
    this.ambientTextures[index] = null;
    for (const layer of authoredLayers(module)) {
      if (retained.has(layer.src)) continue;
      void this.catalog.unloadAsset(layer.src).catch((error) => {
        console.warn(`${module.id}: unload background fallito`, error);
      });
    }
    for (const path of collectAmbientAssets(module)) {
      if (retainedAmbient.has(path)) continue;
      void this.catalog.unloadAsset(path).catch((error) => console.warn(`${module.id}: unload ambient fallito`, error));
    }
  }

  private spawnModuleItems(): void {
    for (const object of this.worldObjects) object.destroy();
    this.worldObjects = [];
    this.breakableHits.clear();
    this.completedBreakableGroups.clear();
    this.heldObject = null;
    for (const spawn of this.currentModule.items ?? []) {
      const definition = this.itemDefinitions.get(spawn.item);
      const texture = definition ? this.itemTextures.get(definition.asset) : undefined;
      if (!definition || !texture) {
        console.warn(`${this.currentModule.id}: oggetto non disponibile: ${spawn.item}`);
        continue;
      }
      const object = new WorldObject(definition, texture, { x: spawn.position[0], y: spawn.position[1] }, {
        damaged: definition.damaged_asset ? this.itemTextures.get(definition.damaged_asset) : undefined,
        broken: definition.broken_asset ? this.itemTextures.get(definition.broken_asset) : undefined,
        debris: definition.debris_asset ? this.itemTextures.get(definition.debris_asset) : undefined,
      }, spawn.group ?? null);
      this.worldObjects.push(object);
      this.actors.addChild(object.root);
    }
  }

  private nearestPickup(): WorldObject | null {
    return this.worldObjects
      .filter((object) => object.state === 'ground'
        && isPickupKind(object.definition.kind)
        && itemWithinRange(this.player.position, object.position, 78, 42))
      .sort((a, b) => Math.abs(a.position.x - this.player.position.x) - Math.abs(b.position.x - this.player.position.x))[0] ?? null;
  }

  private nearestFood(): WorldObject | null {
    return this.worldObjects
      .filter((object) => object.state === 'ground'
        && object.definition.kind === 'food'
        && itemWithinRange(this.player.position, object.position, 78, 42))
      .sort((a, b) => Math.abs(a.position.x - this.player.position.x) - Math.abs(b.position.x - this.player.position.x))[0] ?? null;
  }

  private useOrPickupItem(): boolean {
    const food = this.heldObject ? null : this.nearestFood();
    if (food) {
      const healing = food.definition.healing ?? 0;
      this.player.health = Math.min(this.player.maxHealth, this.player.health + healing);
      food.state = 'spent';
      food.root.visible = false;
      this.message = `${food.definition.display_name.toUpperCase()} — +${healing} SALUTE`;
      this.messageTimer = 0.9;
      return true;
    }
    const pickup = this.nearestPickup();
    const interaction = resolveItemInteraction(this.heldObject?.definition.kind ?? null, pickup !== null);
    if (interaction === 'pickup' && pickup) {
      this.heldObject = pickup;
      pickup.pickup();
      this.message = `${pickup.definition.display_name.toUpperCase()} — J USA`;
      this.messageTimer = 1.1;
      return true;
    }
    if (interaction === 'throw' && this.heldObject) {
      const displayName = this.heldObject.definition.display_name.toUpperCase();
      this.heldObject.throwFrom(this.player.position, this.player.facing);
      this.heldObject = null;
      this.player.requestArcadeAttack();
      this.message = `${displayName} — LANCIO`;
      this.messageTimer = 0.7;
      return true;
    }
    if (interaction === 'melee' && this.heldObject) {
      this.player.requestArcadeAttack();
      this.meleeSwingTimer = MELEE_SWING_SECONDS;
      this.meleeStrikeTimer = MELEE_IMPACT_SECONDS;
      this.meleeStrikeResolved = false;
      this.message = `${this.heldObject.definition.display_name.toUpperCase()} — COLPO`;
      this.messageTimer = 0.55;
      return true;
    }
    return false;
  }

  private dropHeldItem(): boolean {
    if (!this.heldObject) return false;
    const dropped = this.heldObject;
    dropped.dropAt(this.player.position, this.player.facing);
    this.heldObject = null;
    this.meleeSwingTimer = 0;
    this.meleeStrikeResolved = true;
    this.message = `${dropped.definition.display_name.toUpperCase()} — LASCIATO`;
    this.messageTimer = 0.7;
    return true;
  }

  private resolveMeleeStrike(): void {
    if (!this.heldObject || this.heldObject.definition.kind !== 'melee') return;
    const enemy = this.enemies
      .filter((target) => !target.dead
        && (target.position.x - this.player.position.x) * this.player.facing >= -12
        && itemWithinRange(this.player.position, target.position, 150, 48))
      .sort((a, b) => Math.abs(a.position.x - this.player.position.x) - Math.abs(b.position.x - this.player.position.x))[0];
    if (!enemy) return;
    const damage = this.heldObject.definition.damage ?? 12;
    const result = enemy.receiveHit(damage, { x: this.player.facing * 310, y: 0 });
    if (!result.accepted) return;
    this.effects.hitSpark({ x: enemy.position.x, y: enemy.visualTop() + 75 }, false);
    this.effects.damageText({ x: enemy.position.x, y: enemy.visualTop() + 55 }, damage, false);
    this.hitStop = Math.max(this.hitStop, 0.055);
    this.screenShake = Math.max(this.screenShake, 3.5);
    this.triggerImpactFlash(false);
    this.impactAudio.play('light');
  }

  private triggerImpactFlash(heavy: boolean): void {
    this.impactFlashTimer = Math.max(this.impactFlashTimer, heavy ? 0.075 : 0.04);
    this.impactFlashStrength = Math.max(this.impactFlashStrength, heavy ? 0.10 : 0.038);
  }

  private spawnItem(itemId: string, position: Vec2): void {
    const definition = this.itemDefinitions.get(itemId);
    const texture = definition ? this.itemTextures.get(definition.asset) : undefined;
    if (!definition || !texture) return;
    const drop = new WorldObject(definition, texture, position, {
      damaged: definition.damaged_asset ? this.itemTextures.get(definition.damaged_asset) : undefined,
      broken: definition.broken_asset ? this.itemTextures.get(definition.broken_asset) : undefined,
      debris: definition.debris_asset ? this.itemTextures.get(definition.debris_asset) : undefined,
    });
    this.worldObjects.push(drop);
    this.actors.addChild(drop.root);
  }

  private resolveBreakableHits(): void {
    const attackBox = this.player.activeAttackBox();
    if (!attackBox) return;
    if (this.breakableAttack !== this.player.currentAttack || this.player.attackElapsed < this.breakableAttackElapsed) {
      this.breakableHits.clear();
      this.breakableAttack = this.player.currentAttack;
    }
    this.breakableAttackElapsed = this.player.attackElapsed;
    for (const object of this.worldObjects) {
      if (object.definition.kind !== 'breakable' || object.state !== 'ground') continue;
      if (this.breakableHits.has(object)) continue;
      if (!rectsIntersect(attackBox, object.hurtbox)) continue;
      const members = object.groupId
        ? this.worldObjects.filter((candidate) => candidate.groupId === object.groupId && candidate.definition.kind === 'breakable')
        : [object];
      for (const member of members) {
        if (member.state !== 'ground' || this.breakableHits.has(member)) continue;
        this.breakableHits.add(member);
        const destroyed = member.hitBreakable();
        this.effects.hitSpark({ x: member.position.x, y: member.position.y - 55 }, destroyed);
        this.hitStop = Math.max(this.hitStop, destroyed ? 0.07 : 0.035);
        this.screenShake = Math.max(this.screenShake, destroyed ? 5 : 2);
        this.triggerImpactFlash(destroyed);
      }
      const groupFinished = members.every((member) => member.state === 'spent');
      if (groupFinished && (!object.groupId || !this.completedBreakableGroups.has(object.groupId))) {
        if (object.groupId) this.completedBreakableGroups.add(object.groupId);
        const rewardSource = members.find((member) => member.definition.id === 'trash_bag') ?? members[0]!;
        const dropItem = selectDropItem(rewardSource.definition);
        if (dropItem) {
          const centerX = members.reduce((sum, member) => sum + member.position.x, 0) / members.length;
          const groundY = Math.max(...members.map((member) => member.position.y));
          this.spawnItem(dropItem, { x: centerX, y: groundY });
          this.message = `${members.length > 1 ? 'GRUPPO' : object.definition.display_name.toUpperCase()} ROTTO — CIBO RILASCIATO`;
          this.messageTimer = 1.0;
        }
      }
    }
  }

  private restart(): void {
    const score = this.player.score;
    this.player.score = Math.max(0, score - 500);
    this.stageComplete = false;
    this.transitionPhase = 'in';
    this.transitionAlpha = 255;
    this.transitionTarget = this.checkpointModule;
    this.enterModule(this.checkpointModule, false);
    this.message = 'CHECKPOINT — RIPROVA';
    this.messageTimer = 1.3;
  }

  private enemyDefaults(profile: CharacterProfile): Required<NonNullable<CharacterProfile['gameplay']['enemy']>> {
    const d = profile.gameplay.enemy ?? {};
    return {
      health: d.health ?? 82,
      aggression: d.aggression ?? 1,
      move_speed_scale: d.move_speed_scale ?? 1,
      damage_scale: d.damage_scale ?? 1,
      attack_speed_scale: d.attack_speed_scale ?? 1,
      heavy_chance: d.heavy_chance ?? 0.13,
      attack_pattern: d.attack_pattern ?? 'weighted',
      cooldown_scale: d.cooldown_scale ?? 1,
      collision_scale: d.collision_scale ?? 1,
      visual_scale: d.visual_scale ?? 1,
      dodge_chance: d.dodge_chance ?? 0,
      dodge_cooldown: d.dodge_cooldown ?? 2.6,
      spawn_fade_seconds: d.spawn_fade_seconds ?? (profile.role === 'boss' ? 0.44 : 0.30),
      label: d.label ?? profile.display_name,
    };
  }

  private spawnNextWave(): void {
    this.waveIndex += 1;
    if (this.waveIndex >= this.waveData.length) return;
    const wave = this.waveData[this.waveIndex]!;
    if (wave.lock_stage !== false) this.encounterCameraX ??= this.cameraX;
    this.waveSpawnCursor = 0;
    this.plannedWaveCharacters = planWaveCharacters(wave, this.defaultEnemyId);
    this.spawnWaveBatch(wave);
    this.reinforcementTimer = 0.45;
    const firstCharacterId = wave.characters?.[0] ?? wave.character ?? this.defaultEnemyId;
    const firstProfile = this.catalog.getProfile(firstCharacterId);
    if (wave.boss ?? false) {
      const bossName = (wave.name ?? firstProfile.display_name).toUpperCase();
      this.message = `${bossName} — RESA DEI CONTI`;
      this.messageTimer = 2.1;
      this.screenShake = 5;
    } else {
      this.message = `ONDATA ${this.waveIndex + 1}/${this.waveData.length}`;
      this.messageTimer = 1.05;
    }
  }

  private spawnWaveBatch(wave: WaveData): void {
    const boss = wave.boss ?? false;
    const batchSize = Math.max(1, Math.min(wave.spawns.length, Math.floor(wave.batch_size ?? wave.spawns.length)));
    const liveCount = this.enemies.filter((enemy) => !enemy.dead).length;
    const end = Math.min(wave.spawns.length, this.waveSpawnCursor + Math.max(0, batchSize - liveCount));
    for (let index = this.waveSpawnCursor; index < end; index += 1) {
      const spawn = wave.spawns[index]!;
      const fixedCharacterId = wave.characters?.[index] ?? wave.character ?? this.defaultEnemyId;
      const characterId = this.plannedWaveCharacters[index] ?? fixedCharacterId;
      const profile = this.catalog.getProfile(characterId);
      const defaults = this.enemyDefaults(profile);
      const enemy = new Enemy(this.catalog.getBank(characterId), { x: spawn[0], y: spawn[1] }, {
        health: wave.health ?? defaults.health,
        aggression: (wave.aggression ?? defaults.aggression) + index * 0.035,
        boss,
        displayName: characterId === fixedCharacterId ? (wave.name ?? (boss ? profile.display_name : defaults.label)) : defaults.label,
        variantIndex: index % 3,
        characterId,
        moveSpeedScale: wave.move_speed_scale ?? defaults.move_speed_scale,
        damageScale: wave.damage_scale ?? defaults.damage_scale,
        attackSpeedScale: wave.attack_speed_scale ?? defaults.attack_speed_scale,
        heavyChance: wave.heavy_chance ?? defaults.heavy_chance,
        attackPattern: wave.attack_pattern ?? defaults.attack_pattern,
        cooldownScale: wave.cooldown_scale ?? defaults.cooldown_scale,
        collisionScale: wave.collision_scale ?? defaults.collision_scale,
        visualScale: defaults.visual_scale * moduleCharacterScale(this.currentModule),
        dodgeChance: wave.dodge_chance ?? defaults.dodge_chance,
        dodgeCooldown: wave.dodge_cooldown ?? defaults.dodge_cooldown,
        spawnFadeSeconds: defaults.spawn_fade_seconds,
      });
      enemy.setPlayfieldBounds(45, this.worldWidth - 45, this.playfieldTop, this.playfieldBottom);
      enemy.setPlayfieldProfile((worldX) => resolveWalkBand(
        this.currentModule,
        worldX,
        [this.playfieldTop, this.playfieldBottom],
      ));
      const entry = resolveWaveEntry(index, this.cameraX, LOGICAL_WIDTH);
      enemy.beginSideEntry(entry.spawnX, entry.targetX);
      this.enemies.push(enemy);
      this.actors.addChild(enemy.root);
    }
    this.waveSpawnCursor = end;
  }

  private requestNextWaveSpawn(): void {
    if (this.waveLoadPending) return;
    const targetWaveIndex = this.waveIndex + 1;
    const wave = this.waveData[targetWaveIndex];
    if (!wave) return;
    const moduleIndex = this.moduleIndex;
    this.waveLoadPending = true;
    const characterIds = waveCharacterIds(wave, this.defaultEnemyId);
    void Promise.all(characterIds.map((id) => this.catalog.ensureCharacter(id))).then(() => {
      if (this.moduleIndex === moduleIndex && this.waveIndex + 1 === targetWaveIndex) this.spawnNextWave();
    }).catch((error) => {
      console.error(`${characterIds.join(', ')}: caricamento nemico fallito`, error);
      this.message = 'NEMICO FUORI PERCORSO — ATTENDI';
      this.messageTimer = 1.8;
    }).finally(() => {
      this.waveLoadPending = false;
    });
  }

  private enforceEncounterBounds(): void {
    if (this.encounterCameraX === null) return;
    const bounds = resolveEncounterBounds(this.encounterCameraX, LOGICAL_WIDTH, this.worldWidth);
    this.player.position.x = Math.max(bounds.left, Math.min(bounds.right, this.player.position.x));
  }

  private startTransition(): void {
    if (this.transitionPhase !== null) return;
    this.transitionPhase = 'out';
    this.transitionAlpha = 0;
    this.transitionTarget = this.moduleIndex + 1;
    this.player.beginState('idle', 'idle');
    this.player.velocity = { x: 0, y: 0 };
  }

  private finishTransitionWhenLoaded(index: number): void {
    if (this.transitionLoading) return;
    this.transitionLoading = true;
    void this.ensureModuleLoaded(index).then(() => {
      if (this.transitionPhase !== 'out' || this.transitionTarget !== index) return;
      this.enterModule(index, true);
      this.transitionPhase = 'in';
      this.transitionAlpha = 255;
      this.transitionLoading = false;
    }).catch((error) => {
      console.error(`Caricamento modulo ${index + 1} fallito`, error);
      this.message = 'ERRORE DI CARICAMENTO — RIPROVA';
      this.messageTimer = 2;
      this.transitionLoading = false;
    });
  }

  private updateTransition(dt: number): void {
    const rate = 255 / Math.max(0.05, MODULE_FADE_SECONDS);
    if (this.transitionPhase === 'out') {
      this.transitionAlpha = Math.min(255, this.transitionAlpha + rate * dt);
      if (this.transitionAlpha >= 255) {
        if (this.transitionTarget >= this.modules.length) {
          this.stageComplete = true;
          this.transitionPhase = null;
          this.transitionAlpha = 0;
          return;
        }
        this.finishTransitionWhenLoaded(this.transitionTarget);
      }
    } else if (this.transitionPhase === 'in') {
      this.transitionAlpha = Math.max(0, this.transitionAlpha - rate * dt);
      if (this.transitionAlpha <= 0) this.transitionPhase = null;
    }
  }

  private tryStartGrab(preferredActorId: number | null = null, comboAssist = false): boolean {
    if (!this.player.canStartGrab) return false;
    const target = selectGrabCandidate(
      this.player.position,
      this.player.facing,
      this.enemies,
      comboAssist ? COMBO_GRAB_RANGE : undefined,
      preferredActorId,
      (enemy) => comboAssist && enemy.actorId === preferredActorId
        ? enemy.canBeComboGrabbed : enemy.canBeGrabbed,
    );
    const started = target ? this.player.beginGrab(target, comboAssist && target.actorId === preferredActorId) : false;
    if (started) {
      this.comboGrabTargetId = null;
      this.comboGrabTimer = 0;
    }
    return started;
  }

  pause(): void {
    this.paused = true;
  }

  private emitFootstep(actor: Player | Enemy, clipBefore: string, frameBefore: number, positionBefore: Vec2): void {
    if (!['walk', 'run'].includes(actor.state) || actor.elevation > 0) return;
    if (Math.hypot(actor.position.x - positionBefore.x, actor.position.y - positionBefore.y) < 0.5) return;
    if (!crossedFootContact(
      clipBefore, frameBefore, actor.animator.name, actor.animator.frameIndex, actor.animator.clip.frames.length,
    )) return;
    this.effects.footstep(actor.position, actor.facing, actor.state === 'run', actor.visualScale > 1.02);
  }

  update(dt: number, input: Input): void {
    if (input.wasPressed('KeyP')) this.paused = !this.paused;
    if (input.wasPressed('F3')) this.debugDraw = !this.debugDraw;
    if (input.wasPressed('KeyR') && this.player.dead) this.restart();
    if (!this.paused && !this.stageComplete && this.transitionPhase === null && this.stageIntroTimer <= 0) {
      const attackPressed = input.wasPressed('KeyJ');
      const jumpPressed = input.wasPressed('KeyK');
      const dropPressed = attackPressed && input.isDown('KeyS') && this.dropHeldItem();
      const forwardHeld = isForwardHeld(
        this.player.facing,
        input.isDown('KeyA'),
        input.isDown('KeyD'),
      );
      if (forwardHeld && this.comboGrabTimer > 0 && this.comboGrabTargetId !== null) {
        this.tryStartGrab(this.comboGrabTargetId, true);
      }
      const action = resolveArcadeAction({
        attackPressed: attackPressed && !dropPressed,
        jumpPressed,
        attackHeld: input.isDown('KeyJ'),
        jumpHeld: input.isDown('KeyK'),
      });
      const grabAction = this.player.grabbedTarget
        ? resolveGrabAction({ attackPressed, jumpPressed })
        : null;
      if (grabAction === 'throw') this.player.requestThrow();
      else if (grabAction === 'strike') this.player.requestGrabStrike();
      else if (action === 'special') this.player.requestSpinSpecial();
      else {
        if (action === 'jump') {
          const horizontalIntent = Number(input.isDown('KeyD')) - Number(input.isDown('KeyA'));
          this.player.requestJump(horizontalIntent);
        }
        if (action === 'attack') {
          if (this.player.isAirborne) this.player.requestAirKick();
          else if (!this.useOrPickupItem() && !this.tryStartGrab()) this.player.requestArcadeAttack();
        }
      }
    }

    if (this.paused) {
      this.updateVisualLayers(dt);
      return;
    }
    this.elapsed += dt;
    this.impactFlashTimer = Math.max(0, this.impactFlashTimer - dt);
    if (this.impactFlashTimer <= 0) this.impactFlashStrength = 0;
    this.comboGrabTimer = Math.max(0, this.comboGrabTimer - dt);
    if (this.comboGrabTimer <= 0) this.comboGrabTargetId = null;
    this.messageTimer = Math.max(0, this.messageTimer - dt);
    if (this.transitionPhase !== null) {
      this.updateTransition(dt);
      this.updateVisualLayers(dt);
      return;
    }
    if (this.stageIntroTimer > 0) {
      this.stageIntroTimer = Math.max(0, this.stageIntroTimer - dt);
      this.player.update(dt, input, false);
      this.updateVisualLayers(dt);
      return;
    }
    this.preloadNextModule();
    if (this.stageComplete) {
      this.updateVisualLayers(dt);
      return;
    }

    this.entryLock = Math.max(0, this.entryLock - dt);
    if (this.hitStop > 0) {
      this.hitStop = Math.max(0, this.hitStop - dt);
      this.updateVisualLayers(dt);
      return;
    }

    this.screenShake = Math.max(0, this.screenShake - 24 * dt);
    if (this.screenShake > 0) {
      const amount = Math.min(8, this.screenShake);
      this.shakeOffset = { x: (Math.random() * 2 - 1) * amount, y: (Math.random() * 2 - 1) * amount };
    } else {
      this.shakeOffset = { x: 0, y: 0 };
    }

    this.enemyAttackLock = Math.max(0, this.enemyAttackLock - dt);
    const previous = new Map<number, Vec2>();
    const gaitBefore = new Map<number, { clip: string; frame: number }>();
    for (const actor of [this.player, ...this.enemies]) {
      previous.set(actor.actorId, { ...actor.position });
      gaitBefore.set(actor.actorId, { clip: actor.animator.name, frame: actor.animator.frameIndex });
    }

    const liveBefore = this.enemies.filter((enemy) => !enemy.dead && enemy.state !== 'spawn');
    const combatReady = liveBefore.filter((enemy) => !['hit', 'knockdown', 'getup', 'grabbed'].includes(enemy.state));
    this.player.update(dt, input, this.entryLock <= 0);
    const playerGait = gaitBefore.get(this.player.actorId)!;
    this.emitFootstep(this.player, playerGait.clip, playerGait.frame, previous.get(this.player.actorId)!);
    this.enforceEncounterBounds();
    if (this.heldObject) {
      const useProgress = this.meleeSwingTimer > 0
        ? 1 - this.meleeSwingTimer / MELEE_SWING_SECONDS
        : 0;
      this.heldObject.holdAt(this.player.position, this.player.facing, useProgress);
    }
    this.meleeSwingTimer = Math.max(0, this.meleeSwingTimer - dt);
    this.meleeStrikeTimer = Math.max(0, this.meleeStrikeTimer - dt);
    if (!this.meleeStrikeResolved && this.meleeStrikeTimer <= 0) {
      this.meleeStrikeResolved = true;
      this.resolveMeleeStrike();
    }
    for (const object of this.worldObjects) {
      object.update(dt);
      if (object.state !== 'thrown') continue;
      for (const enemy of this.enemies) {
        if (enemy.dead || object.hitActors.has(enemy.actorId)) continue;
        if (!itemWithinRange(object.position, enemy.position, 58, 44) || object.elevation > 135) continue;
        const damage = object.definition.damage ?? 10;
        const direction = Math.sign(object.velocity.x) || this.player.facing;
        const result = enemy.receiveHit(damage, { x: direction * 440, y: 0 }, true, 330);
        if (!result.accepted) continue;
        object.hitActors.add(enemy.actorId);
        object.state = 'spent';
        object.root.visible = false;
        this.effects.hitSpark({ x: enemy.position.x, y: enemy.visualTop() + 70 }, true);
        this.effects.damageText({ x: enemy.position.x, y: enemy.visualTop() + 50 }, damage, true);
        this.hitStop = Math.max(this.hitStop, 0.085);
        this.screenShake = Math.max(this.screenShake, 6);
        this.triggerImpactFlash(true);
        this.impactAudio.play('throw');
        break;
      }
    }
    if (this.player.isSpinSpecialActive) {
      this.specialFxTimer -= dt;
      if (this.specialFxTimer <= 0) {
        this.effects.fireRush({
          x: this.player.position.x + this.player.facing * 72,
          y: this.player.position.y - this.player.elevation - 92,
        }, this.player.facing);
        this.specialFxTimer = 0.045;
      }
    } else {
      this.specialFxTimer = 0;
    }
    const playerCanBePressured = !['hit', 'knockdown', 'getup'].includes(this.player.state) && !this.player.dead;
    let activeAttacker = combatReady.find((enemy) => enemy.state === 'attack');
    if (!activeAttacker && combatReady.length && this.enemyAttackLock <= 0 && playerCanBePressured) {
      activeAttacker = [...combatReady].sort((a, b) => {
        const ca = Math.max(0, a.attackCooldown) * 95 + Math.abs(a.position.x - this.player.position.x) + Math.abs(a.position.y - this.player.position.y) * 1.7;
        const cb = Math.max(0, b.attackCooldown) * 95 + Math.abs(b.position.x - this.player.position.x) + Math.abs(b.position.y - this.player.position.y) * 1.7;
        return ca - cb;
      })[0];
    }
    const supporters = liveBefore.filter((enemy) => enemy !== activeAttacker).sort((a, b) => a.actorId - b.actorId);
    const supportRank = new Map(supporters.map((enemy, index) => [enemy.actorId, index]));
    const attackBefore = new Map(this.enemies.map((enemy) => [enemy.actorId, enemy.state === 'attack']));
    for (const enemy of this.enemies) {
      enemy.update(dt, this.player, this.enemies, enemy === activeAttacker, supportRank.get(enemy.actorId) ?? 0);
      const gait = gaitBefore.get(enemy.actorId)!;
      this.emitFootstep(enemy, gait.clip, gait.frame, previous.get(enemy.actorId)!);
    }
    for (const thrown of this.enemies) {
      const hits = thrown.thrownBodyHits;
      if (!hits) continue;
      if (thrown.elevation <= 0 || !['knockdown', 'dead'].includes(thrown.state)) {
        thrown.thrownBodyHits = null;
        continue;
      }
      const from = previous.get(thrown.actorId) ?? thrown.position;
      for (const target of this.enemies) {
        if (target === thrown || target.dead || hits.has(target.actorId)) continue;
        if (!thrownBodyCrosses(from, thrown.position, target.position, thrown.elevation)) continue;
        const direction = Math.sign(thrown.velocity.x) || this.player.facing;
        const result = target.receiveHit(12, { x: direction * 360, y: 0 }, true, 370);
        if (!result.accepted) continue;
        hits.add(target.actorId);
        this.player.registerHit(target.actorId, 12);
        this.effects.hitSpark({ x: target.position.x, y: target.visualTop() + 70 }, true);
        this.effects.damageText({ x: target.position.x, y: target.visualTop() + 50 }, 12, true);
        this.hitStop = Math.max(this.hitStop, 0.075);
        this.screenShake = Math.max(this.screenShake, 7);
        this.triggerImpactFlash(true);
        this.impactAudio.play('throw');
      }
    }
    if (this.enemies.some((enemy) => attackBefore.get(enemy.actorId) && enemy.state !== 'attack')) this.enemyAttackLock = Math.max(this.enemyAttackLock, 0.40);

    for (const actor of [this.player, ...this.enemies]) {
      if (!actor.landedThisFrame) continue;
      const heavyLanding = actor.landingImpact >= 390;
      this.effects.landingDust(actor.position, heavyLanding);
      this.screenShake = Math.max(this.screenShake, heavyLanding ? 7 : 4);
      this.hitStop = Math.max(this.hitStop, heavyLanding ? 0.035 : 0.022);
      if (heavyLanding) this.impactAudio.play('fall');
    }

    for (const event of resolvePlayerAttack(this.player, this.enemies)) {
      if (!event.heavy && event.targetActorId !== undefined) {
        this.comboGrabTargetId = event.targetActorId;
        this.comboGrabTimer = COMBO_GRAB_WINDOW_SECONDS;
      }
      this.hitStop = Math.max(this.hitStop, event.hitStop);
      this.screenShake = Math.max(this.screenShake, event.shake);
      this.effects.hitSpark(event.position, event.heavy);
      this.effects.impactStreak(event.position, this.player.facing, event.heavy);
      this.effects.damageText(event.position, event.damage, event.heavy);
      this.triggerImpactFlash(event.heavy);
      this.impactAudio.play(playerImpactCue(this.player.currentAttack?.name, event.heavy || event.targetKilled));
      if (this.player.currentAttack === SPIN_SPECIAL) this.effects.fireRush(event.position, this.player.facing, true);
    }
    this.resolveBreakableHits();
    for (const enemy of this.enemies) {
      const event = resolveEnemyAttack(enemy, this.player);
      if (!event) continue;
      this.hitStop = Math.max(this.hitStop, event.hitStop);
      this.screenShake = Math.max(this.screenShake, event.shake);
      this.effects.hitSpark(event.position, event.heavy);
      this.effects.damageText(event.position, event.damage, event.heavy);
      this.triggerImpactFlash(event.heavy);
      this.enemyAttackLock = Math.max(this.enemyAttackLock, 0.48);
      this.impactAudio.play(event.blocked ? 'block' : enemy.isBoss ? 'boss' : event.heavy ? 'heavy' : 'slap');
    }

    separateActors([this.player, ...this.enemies], this.player);
    preventCrossings(this.player, this.enemies, previous);
    separateActors([this.player, ...this.enemies], this.player);
    this.enforceEncounterBounds();
    for (const actor of [this.player, ...this.enemies]) actor.syncVisual();

    const removed = this.enemies.filter((enemy) => enemy.removeReady);
    this.enemies = this.enemies.filter((enemy) => !enemy.removeReady);
    for (const enemy of removed) {
      this.enemyHud.removeActor(enemy.actorId);
      enemy.destroy();
    }
    this.effects.update(dt);

    const liveEnemies = this.enemies.filter((enemy) => !enemy.dead);
    const activeWave = this.waveData[this.waveIndex];
    if (activeWave && this.waveSpawnCursor < activeWave.spawns.length) {
      this.reinforcementTimer -= dt;
      const batchSize = Math.max(1, Math.floor(activeWave.batch_size ?? activeWave.spawns.length));
      if (liveEnemies.length < batchSize && this.reinforcementTimer <= 0) {
        this.spawnWaveBatch(activeWave);
        this.reinforcementTimer = 0.45;
      }
      this.clearTimer = 0;
      this.moduleClear = false;
    } else if (!liveEnemies.length && this.waveIndex < this.waveData.length - 1) {
      const nextWave = this.waveData[this.waveIndex + 1];
      const triggerReached = this.player.position.x >= (nextWave?.trigger_x ?? 0);
      if (triggerReached) {
        if (nextWave?.lock_stage !== false) {
          this.encounterCameraX ??= this.cameraX;
          this.enforceEncounterBounds();
        }
        this.nextWaveTimer -= dt;
        if (this.nextWaveTimer <= 0) {
          this.requestNextWaveSpawn();
          this.nextWaveTimer = 0.12;
        }
      } else {
        this.encounterCameraX = null;
        this.nextWaveTimer = 0.08;
      }
    } else if (!liveEnemies.length && this.waveIndex === this.waveData.length - 1) {
      this.encounterCameraX = null;
      this.clearTimer += dt;
      if (this.clearTimer > 0.25) this.moduleClear = true;
      if (this.moduleClear && this.player.visualHorizontalBounds().right >= this.exitX - EXIT_TRIGGER_TOLERANCE) this.startTransition();
    } else {
      this.clearTimer = 0;
      this.moduleClear = false;
    }

    this.updateVisualLayers(dt);
  }

  private updateVisualLayers(dt: number): void {
    this.updateCamera(dt);
    this.ambientLayer.update(this.paused ? 0 : dt, this.cameraX, this.shakeOffset);
    const introProgress = 3.2 - this.stageIntroTimer;
    const showingStageIntro = this.stageIntroTimer > 0;
    this.stageCard.visible = showingStageIntro && !this.paused;
    this.hud.root.visible = !showingStageIntro;
    if (this.stageCard.visible) {
      this.stageCard.alpha = Math.min(1, introProgress / 0.22, this.stageIntroTimer / 0.42);
      const pulse = 1 + Math.sin(introProgress * 6) * 0.012;
      this.stageCardName.scale.set(pulse, pulse);
    }
    this.ground.clear();
    for (const actor of [this.player, ...this.enemies]) {
      const fallen = actor.state === 'knockdown' || actor.state === 'dead';
      const radius = actor.collisionRadius;
      const airborneScale = Math.max(0.45, 1 - actor.elevation / 480);
      this.ground
        .ellipse(actor.position.x, actor.position.y + 1, radius.x * (fallen ? 1.18 : 0.92) * airborneScale, (fallen ? 5 : 8) * airborneScale)
        .fill({ color: 0x100b08, alpha: (actor.dead ? 0.10 : 0.20) * airborneScale });
    }
    for (const enemy of this.enemies) {
      if (enemy.dead) continue;
      const color = enemy.isBoss ? 0xb02a24 : (enemy.variantIndex === 1 ? 0x69499b : 0x415c80);
      const width = enemy.isBoss ? 104 : 76;
      this.ground.ellipse(enemy.position.x, enemy.position.y - 1.5, width / 2, 6.5).stroke({ color, width: 2, alpha: 0.95 });
    }

    this.warningGraphics.clear();
    for (const enemy of this.enemies) {
      const ratio = enemy.attackWarningRatio;
      if (ratio <= 0 || enemy.dead) continue;
      const attack = enemy.currentAttack;
      if (attack) {
        const left = enemy.facing > 0 ? enemy.position.x : enemy.position.x - attack.rangeX;
        const width = attack.rangeX;
        this.warningGraphics.roundRect(left, enemy.position.y - 47, width, 54, 18)
          .fill({ color: enemy.isBoss ? 0xf04a31 : 0xf0af32, alpha: 0.12 + ratio * 0.16 })
          .stroke({ color: 0xffd35d, width: 2, alpha: 0.32 + ratio * 0.55 });
      }
      const cx = enemy.position.x + (enemy.isBoss ? 58 : 46);
      const cy = enemy.visualTop() - 20;
      const radius = 13 + ratio * 6;
      this.warningGraphics.circle(cx, cy, radius).stroke({ color: 0xffd44a, width: 3, alpha: 0.95 });
      this.warningGraphics.moveTo(cx, cy - 7).lineTo(cx, cy + 2).stroke({ color: 0xfff0b4, width: 3 });
      this.warningGraphics.circle(cx, cy + 7, 1.8).fill(0xfff0b4);
    }

    this.enemyHud.update(this.enemies);
    this.hud.update(this.player, this.enemies, this.moduleIndex, this.currentModule.id, this.waveIndex, this.waveData.length, this.modules.length);

    this.impactFlash.clear();
    if (this.impactFlashTimer > 0 && !showingStageIntro) {
      const fadeRatio = Math.min(1, this.impactFlashTimer / 0.04);
      this.impactFlash.rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT)
        .fill({ color: 0xffe2a0, alpha: this.impactFlashStrength * fadeRatio });
    }

    this.exitGraphics.clear();
    this.clearText.visible = false;
    if (this.moduleClear && this.transitionPhase === null) {
      const pulse = 0.72 + 0.28 * Math.abs(Math.sin(this.elapsed * 4.8));
      const x = Math.min(1255, Math.round(this.exitX - this.cameraX + 34));
      const nudge = Math.sin(this.elapsed * 8) * 5;
      this.exitGraphics.moveTo(402, 82).lineTo(416, 70).lineTo(878, 70).lineTo(864, 126).lineTo(402, 126).closePath()
        .fill({ color: 0x100a12, alpha: 0.80 }).stroke({ color: 0xffb62a, width: 2.5, alpha: 0.9 });
      for (let chevron = 0; chevron < 2; chevron += 1) {
        const tip = x - chevron * 22 + nudge;
        this.exitGraphics.moveTo(tip - 34, 532).lineTo(tip, 555).lineTo(tip - 34, 578)
          .lineTo(tip - 23, 555).closePath().fill({ color: 0xffb82a, alpha: Math.max(0.42, pulse - chevron * 0.18) });
      }
      this.clearText.visible = this.messageTimer <= 0;
      this.clearText.text = this.moduleIndex === this.modules.length - 1
        ? `${this.currentModule.id} LIBERO — PROSEGUI A DESTRA!`
        : 'AREA LIBERA — PROSEGUI A DESTRA!';
    }

    this.messagePanel.clear();
    this.messageText.visible = this.messageTimer > 0 && !showingStageIntro;
    if (this.messageText.visible) {
      this.messageText.text = this.message;
      const width = Math.max(260, this.messageText.width + 34);
      this.messagePanel.roundRect(640 - width / 2, 100, width, 44, 4).fill({ color: 0x000000, alpha: 0.72 });
    }

    this.debug.clear();
    if (this.debugDraw) this.drawDebug();

    this.overlay.clear();
    this.overlayTitle.visible = false;
    this.overlaySubtitle.visible = false;
    if (this.paused) this.showCenterOverlay('PAUSA', 'P / PAUSA — CONTINUA');
    else if (this.player.dead) this.showCenterOverlay(`${this.catalog.getProfile(this.playerId).display_name} È A TERRA`, 'R / RIPROVA — RIPARTI DAL CHECKPOINT');
    else if (this.stageComplete) this.showCenterOverlay(`${this.currentModule.id} COMPLETATO`, 'DEMO ZEN — ALTRI MODULI IN LAVORAZIONE');

    this.fade.clear();
    if (this.transitionPhase !== null && this.transitionAlpha > 0) {
      this.fade.rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT).fill({ color: 0x000000, alpha: this.transitionAlpha / 255 });
    }
  }

  private showCenterOverlay(title: string, subtitle: string): void {
    this.overlay.rect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT).fill({ color: 0x000000, alpha: 0.70 });
    this.overlayTitle.visible = true;
    this.overlaySubtitle.visible = true;
    this.overlayTitle.text = title;
    this.overlaySubtitle.text = subtitle;
  }

  private drawDebug(): void {
    const g = this.debug;
    const walkBand = sampleWalkBand(
      this.currentModule,
      this.worldWidth,
      [this.playfieldTop, this.playfieldBottom],
      48,
    );
    const polygon = [
      ...walkBand.map(({ x, top }) => ({ x, y: top })),
      ...[...walkBand].reverse().map(({ x, bottom }) => ({ x, y: bottom })),
    ];
    g.poly(polygon).fill({ color: 0x28ff6e, alpha: 0.12 }).stroke({ color: 0x28ff6e, width: 2, alpha: 0.95 });
    if (this.currentModule.horizon_y !== undefined) {
      g.moveTo(0, this.currentModule.horizon_y).lineTo(this.worldWidth, this.currentModule.horizon_y)
        .stroke({ color: 0xff45d7, width: 2, alpha: 0.85 });
    }
    for (const actor of [this.player, ...this.enemies]) {
      const hb = actor.hurtbox;
      g.rect(hb.x, hb.y, hb.width, hb.height).stroke({ color: 0x50d2ff, width: 2 });
      const r = actor.collisionRadius;
      g.ellipse(actor.position.x, actor.position.y, r.x, r.y).stroke({ color: 0xb95aff, width: 2 });
      g.moveTo(actor.position.x, actor.position.y - 92).lineTo(actor.position.x + actor.facing * 58, actor.position.y - 92).stroke({ color: 0xffeb46, width: 3 });
    }
    const pb = this.player.activeAttackBox();
    if (pb) g.rect(pb.x, pb.y, pb.width, pb.height).stroke({ color: 0xffd228, width: 2 });
    for (const enemy of this.enemies) {
      const box = enemy.activeAttackBox();
      if (box) g.rect(box.x, box.y, box.width, box.height).stroke({ color: 0xff4646, width: 2 });
    }
  }

  destroy(): void {
    this.impactAudio.destroy();
    for (const enemy of this.enemies) enemy.destroy();
    this.player.destroy();
    this.ambientLayer.destroy();
    this.root.destroy({ children: true });
    const assetPaths = new Set<string>();
    for (const module of this.modules) for (const layer of authoredLayers(module)) assetPaths.add(layer.src);
    for (const module of this.modules) for (const path of collectAmbientAssets(module)) assetPaths.add(path);
    for (const item of this.itemDefinitions.values()) assetPaths.add(item.asset);
    for (const path of assetPaths) void this.catalog.unloadAsset(path).catch(() => undefined);
    for (const id of this.loadedCharacterIds) this.catalog.releaseCharacter(id);
  }
}
