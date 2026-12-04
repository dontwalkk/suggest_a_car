# 🏎️ Blender 3D Car Modeling & Integration Guide

Welcome to the CarSuggest & Apex Horizon Blender 3D Car pipeline!

This guide shows you how to:
1. **Automatically generate 3D cars in Blender** using the built-in python script.
2. **Open Blender to model your own custom cars** by hand.
3. **Export your 3D models into the game** so they appear in-game with custom paint, working steering, rolling wheels, and headlights.

---

## 1. Quick Start: Built-in Blender Generator

We have created an automated Blender generator script that uses your installed Blender (**Blender 5.3**) to build and export 3D car models with accurate geometry, smooth bevels, and animated wheels.

### How to Run the Generator:
Open PowerShell in the project directory and run:
```powershell
& "C:\Program Files (x86)\Steam\steamapps\common\Blender\blender.exe" --background --python scripts/generate_blender_cars.py
```

This will automatically sculpt and export ready-to-drive `.glb` models into:
`driving-game/public/models/cars/`

Currently generated models:
- `chevrolet-corvette.glb` — Low mid-engine wedge, front splitter, side air scoops, engine glass deck, and wing spoiler.
- `porsche-911.glb` — Raised bug-eye front fenders, sloping teardrop fastback roof, ducktail spoiler, and full-width red LED lightbar.
- `ford-mustang-gt.glb` — Muscular hood power bulge, deep trapezoid grille, fastback roof, and iconic 3-bar vertical tri-bar taillights.
- `tesla-model-3.glb` — Ultra-aerodynamic nose (grille-less), flush handles, panoramic glass canopy, and turbine wheels.
- `jeep-wrangler.glb` — Rugged upright SUV, 7-slot front grille, retro round headlights, high clearance, and rear-mounted spare tire.
- `ford-f-150.glb` — Heavy-duty pickup truck, dual-tier chrome grille, tall upright hood, crew cab, and open cargo bed.
- `toyota-camry.glb` — Modern sporty mid-size sedan with aggressive angular lower front fascia and trunk lip.
- `apex-hatch.glb` — Starter hot-hatch with front chin splitter and roof spoiler.

---

## 2. Modeling Your Own Custom Cars in Blender

You can open Blender and design any car you want!

### Where Blender Is Installed:
- **Executable path**: `C:\Program Files (x86)\Steam\steamapps\common\Blender\blender.exe`
- Or launch Blender directly from **Steam**.

### Naming Conventions for Game Features:
When modeling in Blender, give your objects or materials these names so the game's Three.js engine knows how to animate and customize them:

| Object / Material Name | What the Game Engine Does |
| :--- | :--- |
| **`Body`** or **`Body_Hood`** / **`Body_Roof`** | Receives the player's custom garage paint (Gloss, Metallic, Matte, Neon) and body color. |
| **`Cabin_Glass`** | Renders with high-end dark tinted transparent automotive glass shaders. |
| **`Wheel_FL`** | **Front Left Wheel**: Automatically steers with player steering inputs and spins when accelerating/braking. |
| **`Wheel_FR`** | **Front Right Wheel**: Automatically steers and spins. |
| **`Wheel_RL`** | **Rear Left Wheel**: Automatically spins when driving. |
| **`Wheel_RR`** | **Rear Right Wheel**: Automatically spins when driving. |
| **`Rim`** or **`Rim_Alloy`** | Receives the player's custom rim finish and rim colors selected in the garage. |
| **`Headlight_L`** / **`Headlight_R`** | Emissive bright white LED headlights (illuminates the night city). |
| **`Taillight_L`** / **`Taillight_R`** | Emissive red LED taillights that flare brightly when braking or using the handbrake. |
| **`Spoiler`** | Optional aerodynamic wing or lip spoiler. |

---

## 3. How to Export from Blender to the Game

When you finish modeling your car in Blender:

1. In Blender, click **File** > **Export** > **glTF 2.0 (.glb/.gltf)**.
2. In the export settings on the right:
   - **Format**: `glTF Binary (.glb)`
   - **Transform** > **+Y Up**: Checked (Default)
3. Save the file directly to:
   ```
   c:\Users\rober\OneDrive\Programming\carsuggest\driving-game\public\models\cars\<car-id>.glb
   ```
   *(For example: `toyota-supra.glb`, `bmw-m3.glb`, `audi-r8.glb`, etc. Use the ID from `src/data/cars.js` or `driving-game/shared/catalog.js`)*.
4. **Done!** Next time you select that car in CarSuggest or enter the game, the game will load your custom 3D model!
