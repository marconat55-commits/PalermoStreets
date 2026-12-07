# Palermo Streets — riprendere il progetto su un nuovo PC

## Dove si trova l'ultima versione

Il progetto ufficiale è qui:

**https://github.com/marconat55-commits/PalermoStreets**

Il ramo usato per lo sviluppo è **`final-fight-rebuild`**. Contiene il gioco PixiJS aggiornato, i moduli approvati M01–M04 e l'anteprima M05 in lavorazione.

## Prima preparazione

1. Installa **Git for Windows**.
2. Installa **Node.js 22 LTS**.
3. Apri PowerShell nella cartella in cui vuoi conservare il progetto.
4. Esegui:

```powershell
git clone --branch final-fight-rebuild --single-branch https://github.com/marconat55-commits/PalermoStreets.git
Set-Location PalermoStreets
npm.cmd ci
npm.cmd run dev
```

5. Apri l'indirizzo mostrato dal terminale, normalmente **http://localhost:5173/**.

In alternativa, dopo `npm.cmd ci`, puoi usare:

- `GIOCA_PALERMO_STREETS.bat` per avviare il gioco;
- Visual Studio Code → **File → Apri cartella** → `PalermoStreets`, poi `npm.cmd run dev` nel terminale.

## Avvii successivi

Apri la stessa cartella ed esegui:

```powershell
npm.cmd run dev
```

Lo script di avvio controlla il ramo `final-fight-rebuild` e scarica automaticamente gli aggiornamenti pubblicati, senza sovrascrivere eventuali modifiche locali.

Apri l'indirizzo mostrato nel terminale senza vecchi parametri nell'URL. Dopo la scelta del personaggio compare automaticamente la selezione dei moduli. Lascia il terminale aperto mentre giochi; dopo il riavvio del PC devi avviare nuovamente il comando.

## Controllo rapido

Per verificare manualmente di essere sulla versione giusta:

```powershell
git branch --show-current
git pull --ff-only origin final-fight-rebuild
```

Il primo comando deve mostrare `final-fight-rebuild`. Il secondo deve concludersi senza conflitti.

Non occorre copiare `node_modules`, `dist` o cache dal vecchio PC: vengono ricreati localmente.
