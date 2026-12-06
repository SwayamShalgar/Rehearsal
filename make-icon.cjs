const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

(async () => {
  const folder = path.join(__dirname, 'assets');

  fs.mkdirSync(folder, { recursive: true });

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg"
         width="512" height="512" viewBox="0 0 512 512">
      <rect width="512" height="512" rx="110" fill="#101318"/>
      <rect x="20" y="20" width="472" height="472" rx="92"
            fill="none" stroke="#303742" stroke-width="8"/>
      <path d="M145 375V220h55v27c19-27 45-38 78-34v56c-49-7-78 16-78 63v43z"
            fill="#edc68a"/>
      <path d="M278 190l80-80m-72 0h72v72"
            fill="none" stroke="#edc68a" stroke-width="23"
            stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;

  await sharp(Buffer.from(svg))
    .png()
    .toFile(path.join(folder, 'icon.png'));

  const png = await sharp(Buffer.from(svg))
    .resize(256, 256)
    .png()
    .toBuffer();

  const header = Buffer.alloc(22);

  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18);

  fs.writeFileSync(
    path.join(folder, 'icon.ico'),
    Buffer.concat([header, png])
  );

  console.log('Created Rehearsal application icons.');
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});