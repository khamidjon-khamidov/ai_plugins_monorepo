#!/usr/bin/env bash
# Syncs all active projects in scripts/projects.json (Kashfiyotchim, Goal Tracker, etc.)
# into ui_ux/pages/board-data/<projectId>/ + ui_ux/pages/board-data/projects.json
# and rebuilds the Figma-like zero-login GitHub Pages bundle.
#
# Usage:
#   ui_ux/scripts/publish-pages.sh [--sync-goal-tracker] [--capture-kashfiyotchim]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UI_UX_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PROJECTS_JSON="$SCRIPT_DIR/projects.json"

SYNC_GT=true
CAPTURE_KK=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --capture-kashfiyotchim) CAPTURE_KK=true; shift ;;
    --no-sync-goal-tracker) SYNC_GT=false; shift ;;
    -h|--help)
      echo "Usage: $0 [--capture-kashfiyotchim] [--no-sync-goal-tracker]"
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

if [[ "$CAPTURE_KK" == true ]]; then
  bash "$SCRIPT_DIR/capture.sh" --all
fi

if [[ "$SYNC_GT" == true && -f "$SCRIPT_DIR/sync-goal-tracker.mjs" ]]; then
  node "$SCRIPT_DIR/sync-goal-tracker.mjs" || echo "[publish-pages] Note: Goal Tracker sync skipped (source dir unavailable)."
fi

echo "[publish-pages] Building Design Board server & Figma-like static UI..."
(cd "$UI_UX_DIR" && npm run build)

DEST_DATA="$UI_UX_DIR/pages/board-data"
rm -rf "$DEST_DATA"
mkdir -p "$DEST_DATA"

node -e '
  const fs = require("fs");
  const os = require("os");
  const path = require("path");

  const projectsFile = process.argv[1];
  const destRoot = process.argv[2];
  const cfg = JSON.parse(fs.readFileSync(projectsFile, "utf8"));

  const expandHome = (p) => (p && p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p);

  const catalogProjects = [];

  for (const p of cfg.projects) {
    const boardDir =
      p.id === "kashfiyotchim" && process.env.DESIGN_BOARD_DIR
        ? process.env.DESIGN_BOARD_DIR
        : expandHome(p.boardDir);
    const manifestPath = path.join(boardDir, "manifest.json");

    let screenCount = 0;
    let updatedAtLocal = undefined;
    let groups = p.groups || [];

    if (fs.existsSync(manifestPath)) {
      const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      delete m.outputDir;
      m.projectId = p.id;
      m.projectName = p.name;
      m.groups = m.groups || p.groups || [];
      m.features = m.features || p.features || m.groups.map((g) => ({ ...g, group: g.id }));
      m.screens = (m.screens || []).map((s) => {
        const group = s.group || s.app || (m.groups[0] && m.groups[0].id) || "main";
        const feature = s.feature || (p.screenFeatureMap && p.screenFeatureMap[s.id]) || group;
        return { ...s, group, feature };
      });
      m.newFeatures = (m.newFeatures || []).map((nf) => ({
        ...nf,
        screens: (nf.screens || []).map((s) => {
          const group = s.group || s.app || (m.groups[0] && m.groups[0].id) || "main";
          const feature = s.feature || (p.screenFeatureMap && p.screenFeatureMap[s.id]) || group;
          return { ...s, group, feature, featureSectionId: nf.id };
        }),
      }));

      screenCount = m.screens.length;
      updatedAtLocal = m.updatedAtLocal;
      groups = m.groups;

      const projDest = path.join(destRoot, p.id);
      fs.mkdirSync(path.join(projDest, "current"), { recursive: true });
      fs.mkdirSync(path.join(projDest, "layers"), { recursive: true });
      fs.mkdirSync(path.join(projDest, "frames"), { recursive: true });
      fs.writeFileSync(path.join(projDest, "manifest.json"), JSON.stringify(m, null, 2) + "\n", "utf8");

      const copyDirFiles = (src, dst, exts) => {
        if (!fs.existsSync(src)) return 0;
        fs.mkdirSync(dst, { recursive: true });
        let count = 0;
        for (const f of fs.readdirSync(src)) {
          if (exts.some((ext) => f.endsWith(ext))) {
            fs.copyFileSync(path.join(src, f), path.join(dst, f));
            count++;
          }
        }
        return count;
      };

      copyDirFiles(path.join(boardDir, "current"), path.join(projDest, "current"), [".png"]);
      const layerFiles = copyDirFiles(path.join(boardDir, "layers"), path.join(projDest, "layers"), [".json"]);
      let frameFiles = 0;
      const srcFrames = path.join(boardDir, "frames");
      if (fs.existsSync(srcFrames)) {
        for (const f of fs.readdirSync(srcFrames)) {
          if (f.endsWith(".json") || f.endsWith(".css")) {
            fs.copyFileSync(path.join(srcFrames, f), path.join(projDest, "frames", f));
            if (f.endsWith(".json")) frameFiles++;
          }
        }
      }
      // Copy any New Features subsection assets
      for (const nf of m.newFeatures) {
        const nfSrc = path.join(boardDir, "sections", nf.id);
        const nfDst = path.join(projDest, "sections", nf.id);
        copyDirFiles(path.join(nfSrc, "current"), path.join(nfDst, "current"), [".png"]);
        copyDirFiles(path.join(nfSrc, "layers"), path.join(nfDst, "layers"), [".json"]);
        copyDirFiles(path.join(nfSrc, "frames"), path.join(nfDst, "frames"), [".json", ".css"]);
      }
      console.log(`[publish-pages] Synced ${p.name}: ${screenCount} screens, ${layerFiles} layers, ${frameFiles} real DOM frames`);
    }

    catalogProjects.push({
      id: p.id,
      name: p.name,
      tagline: p.tagline,
      status: p.status,
      accentColor: p.accentColor,
      platform: p.platform,
      codeHint: p.codeHint,
      captureCommandTemplate: p.captureCommandTemplate,
      groups,
      features: p.features || [],
      screenCount,
      updatedAtLocal,
    });
  }

  const catalog = {
    version: cfg.version || 2,
    defaultProjectId: cfg.defaultProjectId || "kashfiyotchim",
    projects: catalogProjects,
  };

  fs.writeFileSync(path.join(destRoot, "projects.json"), JSON.stringify(catalog, null, 2) + "\n", "utf8");
' "$PROJECTS_JSON" "$DEST_DATA"
