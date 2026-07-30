const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);

    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function main() {
  const rootDir = __dirname;
  const stagingDir = path.join(rootDir, 'dist-desktop-staging');
  const outputDir = path.join(rootDir, 'dist-desktop');

  console.log('--- Desktop Packaging Staging ---');

  // Clean staging and output directories
  if (fs.existsSync(stagingDir)) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
  fs.mkdirSync(stagingDir, { recursive: true });

  // Copy dist folder containing built Vite assets, WASM, and models
  console.log('Copying built client assets (Vite dist) to staging...');
  const srcDist = path.join(rootDir, 'dist');
  if (!fs.existsSync(srcDist)) {
    console.error('Error: "dist" folder does not exist. Running client build first...');
    execSync('npm run build', { stdio: 'inherit' });
  }
  copyDirSync(srcDist, path.join(stagingDir, 'dist'));

  // Copy Electron main process entry point
  console.log('Copying electron-main.cjs to staging...');
  fs.copyFileSync(
    path.join(rootDir, 'electron-main.cjs'),
    path.join(stagingDir, 'electron-main.cjs')
  );

  // Write minimal package.json for the Electron staging container
  console.log('Generating staging package.json...');
  const stagingPkg = {
    name: 'id-card-smart-crop-desktop',
    version: '1.0.0',
    main: 'electron-main.cjs',
    private: true
  };
  fs.writeFileSync(
    path.join(stagingDir, 'package.json'),
    JSON.stringify(stagingPkg, null, 2)
  );

  console.log('Staging prepared successfully.');

  // Run electron-packager
  console.log('\n--- Packaging Desktop Binary ---');
  console.log('Running electron-packager...');
  const packCmd = `npx electron-packager "${stagingDir}" BGRemoveAndCropping --platform=win32 --arch=x64 --out="${outputDir}" --overwrite`;
  execSync(packCmd, { stdio: 'inherit' });

  // Compress package folder to ZIP using PowerShell
  console.log('\n--- Creating ZIP Archive ---');
  console.log('Compressing output folder...');
  const packagedFolder = path.join(outputDir, 'BGRemoveAndCropping-win32-x64');
  const zipFile = path.join(outputDir, 'BGRemoveAndCropping-win32-x64.zip');
  
  try {
    const zipCmd = `powershell -NoProfile -Command "Compress-Archive -Path '${packagedFolder}' -DestinationPath '${zipFile}' -Force"`;
    execSync(zipCmd, { stdio: 'inherit' });
    console.log(`ZIP archive successfully created: ${zipFile}`);
  } catch (err) {
    console.error('Warning: PowerShell zip compression failed. You can zip the "dist-desktop/BGRemoveAndCropping-win32-x64" folder manually.');
  }

  // Cleanup staging directory
  console.log('\nCleaning up staging files...');
  fs.rmSync(stagingDir, { recursive: true, force: true });

  console.log('\nDesktop application build completed successfully!');
}

main().catch(console.error);
