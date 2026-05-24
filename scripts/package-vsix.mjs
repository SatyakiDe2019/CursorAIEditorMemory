#!/usr/bin/env node
/**
 * Minimal VSIX packer (no vsce) for local install testing.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

function manifest(pkg, publisher) {
  return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="${pkg.name}" Version="${pkg.version}" Publisher="${publisher}" />
    <DisplayName>${pkg.displayName}</DisplayName>
    <Description xml:space="preserve">${pkg.description}</Description>
    <Tags></Tags>
    <Categories>${(pkg.categories || []).join(",")}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Engine Version="${pkg.engines.vscode}" />
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
  </Assets>
</PackageManifest>`;
}

const contentTypes = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="json" ContentType="application/json" />
  <Default Extension="js" ContentType="application/javascript" />
  <Default Extension="vsixmanifest" ContentType="text/xml" />
  <Default Extension="html" ContentType="text/html" />
  <Default Extension="css" ContentType="text/css" />
  <Default Extension="svg" ContentType="image/svg+xml" />
  <Default Extension="png" ContentType="image/png" />
  <Default Extension="toml" ContentType="application/octet-stream" />
  <Default Extension="py" ContentType="application/octet-stream" />
  <Default Extension="mjs" ContentType="application/javascript" />
</Types>`;

function pack(extRel) {
  const extRoot = path.join(ROOT, extRel);
  const pkg = readJson(path.join(extRoot, "package.json"));
  const publisher = pkg.publisher || "inbuilt-memory";
  const staging = path.join(ROOT, ".vsix-staging", pkg.name);
  const extDir = path.join(staging, "extension");
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(extDir, { recursive: true });

  const include = ["package.json", "out", "bundled", "node_modules"];
  for (const name of include) {
    const src = path.join(extRoot, name);
    if (!fs.existsSync(src)) {
      console.error(`Missing ${src} — run: npm run build:extensions`);
      process.exit(1);
    }
    spawnSync("cp", ["-R", src, path.join(extDir, name)], { stdio: "inherit" });
  }

  fs.writeFileSync(path.join(staging, "[Content_Types].xml"), contentTypes);
  fs.writeFileSync(
    path.join(staging, "extension.vsixmanifest"),
    manifest(pkg, publisher),
  );

  const vsixName = `${pkg.name}-${pkg.version}.vsix`;
  const vsixPath = path.join(extRoot, vsixName);
  fs.rmSync(vsixPath, { force: true });
  const zip = spawnSync("zip", ["-r", "-q", vsixPath, "."], { cwd: staging, stdio: "inherit" });
  if (zip.status !== 0) process.exit(zip.status ?? 1);
  fs.rmSync(staging, { recursive: true, force: true });
  console.log(`Created ${vsixPath}`);
}

for (const ext of process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["packages/vscode-extension", "packages/cursor-extension"]) {
  pack(ext);
}
