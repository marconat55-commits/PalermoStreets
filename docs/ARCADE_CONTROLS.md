# Arcade controls

The control scheme deliberately uses two action buttons.

- WASD or arrow keys: move in eight directions.
- J: four-hit arcade combo; aerial attack while airborne; acquire a nearby enemy and strike while holding them.
- K: jump; throw the held enemy while in grab state.
- Double-tap a direction: run horizontally, vertically or diagonally.
- Run + J: running knockdown attack.
- J+K: advancing fire special with temporary invulnerability and multi-enemy knockback. It does not consume health.

Outside a grab, the J+K chord always has priority over the individual J and K actions. During a grab, K has priority and performs the throw. A grab no longer starts merely by walking into an enemy and releases automatically if no follow-up is entered.

## PC and touch edition — final-fight-rebuild

- Touch controls appear automatically on touch devices; the top-right button can show or hide them on any PC. `?touch=1` also enables them for testing.
- The left stick supports eight directions, a neutral dead zone and double-tap running.
- A is J: attack, combo continuation, aerial attack, pickup, grab or grab strike according to context.
- B is K: jump, or throw while holding an enemy.
- A+B is the same chord as J+K. It supports a single finger and follows the same special/throw priority.
- Menu: use the stick to select a fighter or stage, then press CONFERMA. Keyboard Enter remains available.
- Pausa is P, Riprova is R (only after defeat), Titolo is Esc. Fullscreen has a button where the browser supports it.
- Each finger owns its input independently. Pointer cancellation, lost capture, page hiding, resize and scene changes release touch input; a release never cancels a different finger or a held keyboard key.
- The control dock is outside the game canvas; in phone landscape it uses the two side margins. Switching away from the game pauses combat until P or Pausa is pressed. Coordinates, hitboxes, animation timing, combo data and AI remain in the existing PixiJS simulation.

The original `crowdfunding-rebuild` branch is independent. Local startup and the stage editor publish action in this edition target only `final-fight-rebuild`.
