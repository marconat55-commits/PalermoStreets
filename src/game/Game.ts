import { Application, Assets, Texture } from 'pixi.js';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH } from './config';
import { Input } from './input/Input';
import { TouchControls } from './input/TouchControls';
import { getStageEntry, loadCharacterFrameMeta, loadCharacterIndex, loadCharacterProfile, loadRuntimeManifest, loadStage, loadStageItems } from './data/loadData';
import { AssetCatalog } from './assets/AssetCatalog';
import { TitleScene } from './scenes/TitleScene';
import { CharacterSelectScene } from './scenes/CharacterSelectScene';
import { StageSelectScene, type StageSelectionOption } from './scenes/StageSelectScene';
import { StageScene } from './scenes/StageScene';
import type { Scene } from './scenes/Scene';
import type { CharacterProfile, RuntimeStageEntry, StageData } from './types';
import { publicUrl } from './data/paths';
import { resolveStartModuleIndex, shouldShowStageSelect } from './stage/debugStart';
import { collectModulePrimaryItemAssets } from './stage/moduleItems';
import { collectAmbientAssets } from './stage/ambientAssets';
import { SelectionMusic } from './audio/SelectionMusic';

export class Game {
  private readonly enemyPilot: boolean;
  constructor(enemyPilot = false) { this.enemyPilot = enemyPilot; }
  readonly app = new Application();
  readonly input = new Input();
  private touchControls: TouchControls | null = null;
  private scene: Scene | null = null;
  private titleScene: TitleScene | null = null;
  private characterSelectScene: CharacterSelectScene | null = null;
  private stageSelectScene: StageSelectScene | null = null;
  private selectionMusic: SelectionMusic | null = null;
  private catalog!: AssetCatalog;
  private stageData!: StageData;
  private stageEntry!: RuntimeStageEntry;
  private defaultPlayerId = 'marco';
  private defaultEnemyId = 'talebano';
  private titleBackground!: Texture;
  private startingStage = false;
  private openingCharacterSelect = false;
  private initialStagePreload: Promise<void> | null = null;
  private initialStageLoadCompleted = 0;
  private initialStageLoadTotal = 0;
  private selectedPlayerLoaded = false;
  private stageCreation: Promise<void> = Promise.resolve();
  private selectionRequestedCharacterId: string | null = null;
  private selectionCachedCharacterId: string | null = null;
  private playerProfiles: Array<Pick<CharacterProfile, 'id' | 'display_name' | 'selection'>> = [];
  private startModuleIndex = 0;
  private startChoiceIndex = 0;
  private stageChoices: Array<StageSelectionOption & { entry: RuntimeStageEntry; data: StageData; moduleIndex: number }> = [];
  private initialStageLoadEpoch = 0;
  private stageSelectionEnabled = false;
  private selectedPlayerId: string | null = null;

  async init(host: HTMLElement): Promise<void> {
    await this.app.init({
      width: LOGICAL_WIDTH,
      height: LOGICAL_HEIGHT,
      background: 0x000000,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      // PixiJS currently recommends WebGL for production; WebGPU remains an
      // opt-in experiment until browser implementations converge.
      preference: 'webgl',
    });
    host.appendChild(this.app.canvas);
    this.touchControls = new TouchControls(this.input, () => this.resizeCanvas());
    this.app.stage.sortableChildren = true;
    this.resizeCanvas();
    window.addEventListener('resize', () => this.resizeCanvas());
    window.addEventListener('blur', () => {
      if (this.scene instanceof StageScene) this.scene.pause();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.scene instanceof StageScene) this.scene.pause();
    });

    const [runtime, index, titleBackground] = await Promise.all([
      loadRuntimeManifest(),
      loadCharacterIndex(),
      Assets.load<Texture>(publicUrl('assets/ui/title/palermo_night.png')),
    ]);
    const enemyPilot = this.enemyPilot;
    if (enemyPilot) {
      this.stageEntry = { ...getStageEntry(runtime), data: 'data/stage_tignusu_pilot.json' };
      this.stageData = await loadStage(this.stageEntry);
      this.startModuleIndex = resolveStartModuleIndex(window.location.search, this.stageData.modules);
    } else {
      const stages = await Promise.all(runtime.stages.map(async (entry) => ({ entry, data: await loadStage(entry) })));
      this.stageChoices = stages.flatMap(({ entry, data }) => data.modules.map((module, moduleIndex) => ({
        entry, data, module, moduleIndex, stageId: entry.id, stageName: data.stage_name,
      })));
      const requestedStageId = new URLSearchParams(window.location.search).get('stage');
      const selectedStage = stages.find(({ entry }) => entry.id === requestedStageId)
        ?? stages.find(({ entry }) => entry.id === runtime.default_stage)
        ?? stages[0];
      if (!selectedStage) throw new Error('Nessuno stage disponibile');
      this.stageEntry = selectedStage.entry;
      this.stageData = selectedStage.data;
      this.startModuleIndex = resolveStartModuleIndex(window.location.search, this.stageData.modules);
      this.startChoiceIndex = Math.max(0, this.stageChoices.findIndex((choice) =>
        choice.stageId === this.stageEntry.id && choice.moduleIndex === this.startModuleIndex));
    }
    this.stageSelectionEnabled = shouldShowStageSelect(window.location.search);
    if (enemyPilot) this.stageSelectionEnabled = false;
    this.titleBackground = titleBackground;
    this.defaultPlayerId = index.default_player;
    this.defaultEnemyId = index.default_enemy;
    this.catalog = new AssetCatalog((profile) => loadCharacterFrameMeta(profile, runtime.legacy_frame_meta));
    const profiles = await Promise.all(index.characters.map((id) => loadCharacterProfile(id)));
    for (const profile of profiles) this.catalog.registerProfile(profile);
    this.playerProfiles = profiles.filter((profile) => profile.role === 'player');
    this.playerProfiles.push(...(index.upcoming_players ?? []).map(profile => ({ ...profile, selection: { ...profile.selection, available: false } })));

    void this.preloadInitialStage().catch((error) => {
      console.error('Precaricamento stage iniziale fallito', error);
    });
    this.showTitle();
    this.app.ticker.add((ticker: { deltaMS: number }) => {
      const dt = Math.min(0.05, ticker.deltaMS / 1000);
      this.update(dt);
      this.input.endFrame();
    });
  }

  private update(dt: number): void {
    this.touchControls?.setMode(this.scene instanceof StageScene ? 'game' : 'menu');
    if (this.input.wasPressed('F11')) void this.toggleFullscreen();
    if (this.input.wasPressed('Escape')) {
      if (this.titleScene) {
        // Nel browser ESC è anche riservato all'uscita dal fullscreen: non chiudiamo la pagina.
      } else {
        this.showTitle();
        return;
      }
    }

    this.scene?.update(dt, this.input);
    if (this.titleScene?.startRequested) void this.showCharacterSelect();
    if (this.characterSelectScene?.editorRequested && this.scene === this.characterSelectScene) {
      this.characterSelectScene.editorRequested = false;
      this.stopSelectionMusic();
      window.location.assign('/tools/stage-editor.html');
      return;
    }
    if (this.characterSelectScene?.confirmRequested && this.scene === this.characterSelectScene) {
      this.selectedPlayerId = this.characterSelectScene.selectedCharacterId;
      if (this.stageSelectionEnabled) this.showStageSelect();
      else void this.startStage();
    }
    if (this.stageSelectScene?.confirmRequested && this.scene === this.stageSelectScene) {
      this.confirmStageSelection();
    }
  }

  private showTitle(): void {
    this.stopSelectionMusic();
    if (this.scene instanceof StageScene) {
      this.initialStagePreload = null;
      this.initialStageLoadCompleted = 0;
      this.initialStageLoadTotal = 0;
    }
    this.startingStage = false;
    this.clearSelectionCharacterCache();
    this.scene?.destroy();
    this.app.stage.removeChildren();
    this.titleScene = new TitleScene(this.titleBackground);
    this.characterSelectScene = null;
    this.stageSelectScene = null;
    this.selectedPlayerId = null;
    this.scene = this.titleScene;
    this.app.stage.addChild(this.titleScene.root);
    // The default fighter is normally confirmed within a few seconds. Loading
    // its atlas behind the title removes that work from the post-selection wait.
    this.requestSelectionCharacter(this.defaultPlayerId);
  }

  private async showCharacterSelect(): Promise<void> {
    const title = this.titleScene;
    if (!title || this.openingCharacterSelect) return;
    this.openingCharacterSelect = true;
    title.setLoading(true);
    try {
      await this.stageCreation;
      if (this.titleScene !== title) return;
      const selection = await CharacterSelectScene.create(
        this.playerProfiles,
        this.defaultPlayerId,
        (id) => this.requestSelectionCharacter(id),
      );
      if (this.titleScene !== title) {
        selection.destroy();
        return;
      }
      title.destroy();
      this.app.stage.removeChildren();
      this.titleScene = null;
      this.characterSelectScene = selection;
      this.stageSelectScene = null;
      this.scene = selection;
      this.app.stage.addChild(selection.root);
      this.selectionMusic ??= new SelectionMusic();
      this.updateInitialStageLoadProgress();
    } catch (error) {
      console.error('Selezione personaggio non caricabile', error);
      title.startRequested = false;
      title.setLoading(false);
    } finally {
      this.openingCharacterSelect = false;
    }
  }

  private showStageSelect(): void {
    const characterSelection = this.characterSelectScene;
    if (!characterSelection || this.scene !== characterSelection) return;
    characterSelection.confirmRequested = false;
    this.selectedPlayerId = characterSelection.selectedCharacterId;
    const stageSelection = new StageSelectScene(this.titleBackground, this.stageChoices, this.startChoiceIndex);
    characterSelection.destroy();
    this.app.stage.removeChildren();
    this.characterSelectScene = null;
    this.stageSelectScene = stageSelection;
    this.scene = stageSelection;
    this.app.stage.addChild(stageSelection.root);
    this.updateInitialStageLoadProgress();
  }

  private confirmStageSelection(): void {
    const selection = this.stageSelectScene;
    if (!selection || this.scene !== selection || this.startingStage) return;
    selection.confirmRequested = false;
    const choice = this.stageChoices[selection.selectedChoiceIndex];
    if (!choice) return;
    if (choice.stageId !== this.stageEntry.id || choice.moduleIndex !== this.startModuleIndex) {
      this.stageEntry = choice.entry;
      this.stageData = choice.data;
      this.startModuleIndex = choice.moduleIndex;
      this.startChoiceIndex = selection.selectedChoiceIndex;
      this.initialStageLoadEpoch += 1;
      this.initialStagePreload = null;
      this.initialStageLoadCompleted = 0;
      this.initialStageLoadTotal = 0;
    }
    void this.startStage();
  }

  private async startStage(): Promise<void> {
    const selection = this.stageSelectScene ?? this.characterSelectScene;
    const playerId = this.selectedPlayerId ?? this.characterSelectScene?.selectedCharacterId;
    if (!selection || !playerId || this.scene !== selection || this.startingStage) return;
    this.startingStage = true;
    let finishCreation!: () => void;
    this.stageCreation = new Promise<void>((resolve) => { finishCreation = resolve; });
    this.selectedPlayerLoaded = false;
    selection.setLoading(true);
    this.updateInitialStageLoadProgress();
    try {
      await Promise.all([
        this.preloadInitialStage(),
        this.catalog.ensureCharacter(playerId).then(() => {
          if (this.scene !== selection) return;
          this.selectedPlayerLoaded = true;
          this.updateInitialStageLoadProgress();
        }),
      ]);
      if (this.scene !== selection) return;
      this.transferSelectionCharacter(playerId);
      const stage = await StageScene.create(
        this.catalog,
        this.stageData,
        this.stageEntry,
        playerId,
        this.defaultEnemyId,
        this.startModuleIndex,
      );
      if (this.scene !== selection) {
        stage.destroy();
        this.initialStagePreload = null;
        this.initialStageLoadCompleted = 0;
        this.initialStageLoadTotal = 0;
        return;
      }
      selection.destroy();
      this.app.stage.removeChildren();
      this.characterSelectScene = null;
      this.stageSelectScene = null;
      this.selectedPlayerId = null;
      this.scene = stage;
      this.app.stage.addChild(stage.root);
      this.stopSelectionMusic();
    } catch (error) {
      console.error('Avvio stage fallito', error);
      if (this.scene !== selection) return;
      this.startingStage = false;
      selection.confirmRequested = false;
      selection.setLoading(false);
    } finally {
      finishCreation();
    }
  }

  private stopSelectionMusic(): void {
    this.selectionMusic?.destroy();
    this.selectionMusic = null;
  }

  private updateInitialStageLoadProgress(): void {
    const total = this.initialStageLoadTotal + (this.startingStage ? 1 : 0);
    const completed = this.initialStageLoadCompleted + (this.startingStage && this.selectedPlayerLoaded ? 1 : 0);
    const progress = this.initialStageLoadTotal > 0 && total > 0
      ? completed / total
      : 0;
    this.characterSelectScene?.setLoadingProgress(progress);
    this.stageSelectScene?.setLoadingProgress(progress);
  }

  private requestSelectionCharacter(id: string): void {
    this.selectionRequestedCharacterId = id;
    void this.catalog.ensureCharacter(id).then(() => {
      if (this.selectionRequestedCharacterId !== id) {
        if (this.selectionCachedCharacterId !== id) this.catalog.releaseCharacter(id);
        return;
      }
      const previous = this.selectionCachedCharacterId;
      this.selectionCachedCharacterId = id;
      if (previous && previous !== id) this.catalog.releaseCharacter(previous);
    }).catch((error) => console.warn(`${id}: precaricamento fallito`, error));
  }

  private transferSelectionCharacter(id: string): void {
    this.selectionRequestedCharacterId = null;
    const previous = this.selectionCachedCharacterId;
    this.selectionCachedCharacterId = null;
    if (previous && previous !== id) this.catalog.releaseCharacter(previous);
  }

  private clearSelectionCharacterCache(): void {
    this.selectionRequestedCharacterId = null;
    const retained = this.selectionCachedCharacterId;
    this.selectionCachedCharacterId = null;
    if (retained) this.catalog.releaseCharacter(retained);
  }

  private async preloadInitialStage(): Promise<void> {
    if (this.initialStagePreload) return this.initialStagePreload;
    const epoch = this.initialStageLoadEpoch;
    this.initialStagePreload = this.loadInitialStageResources().catch((error: unknown) => {
      if (epoch === this.initialStageLoadEpoch) this.initialStagePreload = null;
      throw error;
    });
    return this.initialStagePreload;
  }

  private async loadInitialStageResources(): Promise<void> {
    const epoch = this.initialStageLoadEpoch;
    const firstModule = this.stageData.modules[this.startModuleIndex];
    if (!firstModule) return Promise.reject(new Error('Stage senza moduli'));
    const enabledLayers = firstModule.background_layers?.filter((layer) => layer.enabled !== false);
    const backgroundPaths = enabledLayers?.length
      ? enabledLayers.map((layer) => layer.src)
      : [firstModule.background];
    const firstWave = firstModule.waves?.[0];
    const characterIds = new Set<string>([
      firstWave?.character ?? this.defaultEnemyId,
    ]);
    const itemCatalog = await loadStageItems(this.stageEntry);
    const itemAssets = collectModulePrimaryItemAssets(firstModule, itemCatalog.items);
    const ambientAssets = collectAmbientAssets(firstModule);
    const tasks: Array<Promise<unknown>> = [
      ...backgroundPaths.map((path) => this.catalog.loadBackground(path)),
      ...[...characterIds].map((id) => this.catalog.ensureCharacter(id)),
      ...itemAssets.map((path) => this.catalog.loadBackground(path)),
      ...ambientAssets.map((path) => this.catalog.loadBackground(path)),
    ];
    if (epoch !== this.initialStageLoadEpoch) return;
    this.initialStageLoadCompleted = 0;
    this.initialStageLoadTotal = tasks.length;
    this.updateInitialStageLoadProgress();
    await Promise.all(tasks.map(async (task) => {
      await task;
      if (epoch !== this.initialStageLoadEpoch) return;
      this.initialStageLoadCompleted += 1;
      this.updateInitialStageLoadProgress();
    }));
  }

  private resizeCanvas(): void {
    const ratio = LOGICAL_WIDTH / LOGICAL_HEIGHT;
    const top = this.touchControls?.topInset ?? 0;
    const availableHeight = Math.max(100, window.innerHeight - top - (this.touchControls?.bottomInset ?? 0));
    let width = window.innerWidth - (this.touchControls?.sideInset ?? 0);
    let height = width / ratio;
    if (height > availableHeight) {
      height = availableHeight;
      width = height * ratio;
    }
    this.app.canvas.style.width = `${Math.floor(width)}px`;
    this.app.canvas.style.height = `${Math.floor(height)}px`;
    this.app.canvas.style.top = `${top + availableHeight / 2}px`;
  }

  private async toggleFullscreen(): Promise<void> {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  }
}
