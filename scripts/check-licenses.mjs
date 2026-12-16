import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
const lock=JSON.parse(readFileSync("package-lock.json","utf8"));
const assets=JSON.parse(readFileSync("licenses/assets.json","utf8"));
const allowed=new Set(["MIT","Apache-2.0","MIT OR Apache-2.0","BSD-2-Clause","BSD-3-Clause","ISC","0BSD","CC0-1.0","OFL-1.1"]);
// The reviewed exception is exact-version and local development/CI tooling only.
// Do not infer that a devDependency may be distributed in the application.
const reviewedTools = new Map([
  ["node_modules/@axe-core/playwright", {version:"4.14.1",license:"MPL-2.0",notice:"LICENSE",scope:"Playwright accessibility testing only"}],
  ["node_modules/axe-core", {version:"4.14.1",license:"MPL-2.0",notice:"LICENSE",scope:"Playwright accessibility testing only"}],
  ["node_modules/minimatch", {version:"11.0.13",license:"BlueOak-1.0.0",integrity:"sha512-TWcAlkmh2ownNpGJH476QHAIPg4OOf/tp1RsGS6xsvdc9xmrhRvImOZamqTrcW6z22e/DAuMnGwGPS0loIE88w==",notice:"LICENSE.md",scope:"ESLint tooling only"}],
  ["node_modules/@isaacs/nonrecursive-glob-match", {version:"1.1.0",license:"BlueOak-1.0.0",notice:"LICENSE.md",scope:"ESLint tooling only"}],
  ["node_modules/@img/sharp-libvips-darwin-arm64", {version:"1.3.4",license:"LGPL-3.0-or-later",integrity:"sha512-5R89nBYiRdUlSWJxPhO+GVtaXzXSxKnRu/xqMn3KTA3L9EB9Oy/P+Nn2f2vlhPuUdy/Zusb2DarbyTpGCfEDuw==",notice:"README.md",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-libvips-darwin-x64", {version:"1.3.4",license:"LGPL-3.0-or-later",integrity:"sha512-iR2OKH80yi0U+dUplyh3/xdpFvps6YkCwsXenIJxqxR1v9o+xtKTGbS9H7cps+2Vxjc8B1j96p75NmTGjIhtpQ==",notice:"README.md",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-libvips-linux-arm", {version:"1.3.4",license:"LGPL-3.0-or-later",integrity:"sha512-LmRtTsOHuvM2+wlO2Db37dx5MiZhB0FvSunciw48YjdOkZz9KAiRbm8ujeMOA1INqmei5NapFxYEK1D1ZSidmw==",notice:"README.md",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-libvips-linux-arm64", {version:"1.3.4",license:"LGPL-3.0-or-later",integrity:"sha512-Y3dgX/6lE2QhQb+Gxy0WZxfg9MEm/JBjamZpS2IklP7xIQoKN4hzAm7KcMVGtaVDt3neE9OKBC7vAfonA/Lr1A==",notice:"README.md",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-libvips-linux-ppc64", {version:"1.3.4",license:"LGPL-3.0-or-later",integrity:"sha512-Le6boB8Tai0Nis+gIxIpKx68UDVVIqdR8Tin5Yf1z2LJJQLDJvCDRqRu+jC2qCoD+eIomonmOwB4smBRxfVpYQ==",notice:"README.md",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-libvips-linux-riscv64", {version:"1.3.4",license:"LGPL-3.0-or-later",integrity:"sha512-aHkkIEHPRdQEegJN20MLmGtxYD9R2wQr3Cwpddnu5+YKMt6Uzax7S9h5gpZTo8wyrGuZSlfQ63OevL5mTyOC7Q==",notice:"README.md",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-libvips-linux-s390x", {version:"1.3.4",license:"LGPL-3.0-or-later",integrity:"sha512-ra/mB6MikESDUO7Yg+Mi95bFBb9GsObURuhnOv3OqknjGe9sZrG8tCe9q0xSIGrtLgvgw0gKnFWcK4blSgQOuQ==",notice:"README.md",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-libvips-linux-x64", {version:"1.3.4",license:"LGPL-3.0-or-later",integrity:"sha512-GJ//SSXbnwSDes02umB3nDJLFcQzw8a18V8fyhqr6tV515tOEMdImjjxj1AoafMRz56F3PHgftnj1QEKSU1zkw==",notice:"README.md",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-libvips-linuxmusl-arm64", {version:"1.3.4",license:"LGPL-3.0-or-later",integrity:"sha512-hvulFwtjUcagsis6BBxHwGFwWoNZjgYmULGVrZcyfNbjA8hKILbRxGg15/7w5HDyXHXUos/j6baAWqnCyQ2DWA==",notice:"README.md",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-libvips-linuxmusl-x64", {version:"1.3.4",license:"LGPL-3.0-or-later",integrity:"sha512-6zXKeE/p39I1AmA3cJG35eyBGNqNddLnUXjhwBnsGjFPWqf5VKkDBEqaEkPDoTEtkxwi2vv8Tcr2mDyP4So7Fg==",notice:"README.md",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-wasm32", {version:"0.35.5",license:"Apache-2.0 AND LGPL-3.0-or-later AND MIT",integrity:"sha512-Ptsga1su4tQx+LLF1ECS9U6nz5kmrXKo6XVbtR48Ke3ZRxxgaWBu7IDtEe1quo8hiupwm6WFqxVlXaSf7IINGQ==",notice:"LICENSE",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-win32-arm64", {version:"0.35.5",license:"Apache-2.0 AND LGPL-3.0-or-later",integrity:"sha512-X4t7g+7ZA5DKblCBEXGjUqqemj4vczING/5viFwAL8h4N3qYeyjwdCvRLHi4EdOUI+2Z7UFlp1VM+p/AuEtm6Q==",notice:"LICENSE",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-win32-ia32", {version:"0.35.5",license:"Apache-2.0 AND LGPL-3.0-or-later",integrity:"sha512-5Zm82LoBc43nhwNybZlG7Y1KO//Zhsn306fQl29ZOuStHLGTo3BWL83q3cznX0poxSAMuYL1On/BHBxkBeKr6A==",notice:"LICENSE",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/@img/sharp-win32-x64", {version:"0.35.5",license:"Apache-2.0 AND LGPL-3.0-or-later",integrity:"sha512-x76eH0vEiHlcMQu8Y8IenntaACtddpT6W0wmXtWrnKcnKI7ME5DdgqhAD6SEWOEl1v2zDvkZDhFA9KnURwpfqg==",notice:"LICENSE",optional:true,scope:"Wrangler/Miniflare local development and CI only; no application distribution"}],
  ["node_modules/caniuse-lite", {version:"1.0.30001834",license:"CC-BY-4.0",notice:"LICENSE",scope:"Tailwind CSS v4 / browserlist build tooling only; no application distribution"}],
  ["node_modules/graceful-fs", {version:"4.2.12",license:"BlueOak-1.0.0",notice:"LICENSE.md",scope:"Build tooling only; no application distribution"}],
  ["node_modules/lightningcss", {version:"1.33.0",license:"MPL-2.0",notice:"LICENSE",scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-android-arm64", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-gEpRTalKdosp4Bb8qWtc2iOgE5SeIHlpS1up9bFq2wAyYhl1UdTObYiHe98zEM9SQvSoqQZ1IQD0JNpg3Ml5pg==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-darwin-arm64", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-Sciaz8eenNTKn9b3t7+xr0ipTp9YxKQY4npwQ3mrRuL0BAVHBLyZxofhaKBAVtzmtRZ/zTyo0/to4B1uWG/Djg==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-darwin-x64", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-Z5UPAxzrjlWNNyGy6i65cJzzvgJ5D3T6wMvs+gWpY9d7qRhANrxqAp6LhxIgZhWEw18RfJTGcRxjuLIBr+m8XQ==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-freebsd-x64", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-QQM/Ti/hQajJwCY+RiWuCZ9sdtI/XQk7nDK5vC8kkdwixezOlDgvDx7+RT+QjK6FcFT4MpsuoBnHIo/O3StRRg==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-linux-arm-gnueabihf", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-N7FVBe6iS24MlM6R/4RBTxGhQheZGs7tiQ9U32UtF75NzP5Q7xWPRqLBCKxlRQRk3rY1jCIPLzx7WzOhuUIRLQ==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-linux-arm64-gnu", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-j2v/itmy4HlNxlc6voKXYgBqNi0Ng2LShg4z7GufpEgs05P+2suBVyi9I6YHq5uoVFx9ETin3eCEhLVyXGQnKg==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-linux-arm64-musl", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-yiO5ROMuYQgXbC60yjZU5CYSFZGKXL0HFATXt9mHJn1+zW55oCtMI9NfcVhYLMFDL7gV7oBPon/EmMMGg2OvtQ==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-linux-x64-gnu", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-ar+Ju7LmcN0Jo4FpL4hpFybwNG9/3A/Br5KW2n2jyODg3MEZXaDYADdemoNS+BDNfMgKvylJLj4S5tyRActuAg==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-linux-x64-musl", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-RYiYbkokw0trfKqqzfF55lginwEPrD3OJDfTuJzFs1MK6iFnDenaz1fqLLtX4ITG3OktJQXOeTaw1awrBAlZPw==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-win32-arm64-msvc", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-1K+MPfLSFVpphzpdbfkhlWk6wBrTObBzS2T6db10PNOZgR9GoVsAWzwNyuhUYYbTp23j+4RrncfujZ4uAzXvwA==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
  ["node_modules/lightningcss-win32-x64-msvc", {version:"1.33.0",license:"MPL-2.0",integrity:"sha512-OlEICDx/Xl0FqSp4bry8zFnCvGpig3Gl4gCquvYwHuqJKEC1+n9NgDniFvqHGmMv1ZkqDJrDqKKSykTDX+ehuA==",notice:"LICENSE",optional:true,scope:"Tailwind CSS v4 build tooling only; no application distribution"}],
]);
const dependencies=Object.entries(lock.packages).filter(([name])=>name).map(([name,entry])=>{
  const tool=reviewedTools.get(name);
  const noticePresent=tool ? existsSync(resolve(name,tool.notice)) : false;
  // Optional binaries for other platforms need not be installed. Their exact published
  // package inventories and integrity were reviewed; an installed variant must retain its notice.
  const installed=existsSync(resolve(name));
  const exactOptional=Boolean(tool?.optional && entry.optional===true && tool.integrity===entry.integrity);
  const noticeQualified=noticePresent || (exactOptional && !installed);
  const reviewedLocalTool=Boolean(tool && entry.dev===true && entry.version===tool.version && entry.license===tool.license && (!tool.optional || exactOptional) && noticeQualified);
  return {name,version:entry.version,license:entry.license??null,devOnly:entry.dev===true,installed,reviewed:allowed.has(entry.license)||reviewedLocalTool,reviewScope:reviewedLocalTool?tool.scope:null,noticePresent:tool?noticePresent:null};
});
const files=execFileSync("git",["ls-files","public"],{encoding:"utf8"}).trim().split(/\r?\n/).filter(Boolean);
const assetRecords=files.map(file=>({file,...(assets[file]??{status:"unverified",reason:"No approved provenance record"}),actualSha256:createHash("sha256").update(readFileSync(file)).digest("hex")}));
const failures=[...dependencies.filter(x=>!x.reviewed).map(x=>({dependency:x.name,license:x.license})),...assetRecords.filter(x=>x.status!=="approved"||!x.evidence||!x.license||x.sha256!==x.actualSha256).map(x=>({asset:x.file,reason:x.sha256!==x.actualSha256?"Asset hash missing or changed":x.reason??"Missing verified license/provenance"}))];
const report={dependencies,assets:assetRecords,failures};
const dir=process.env.KAWING_EVIDENCE_DIR;
if(dir){mkdirSync(dir,{recursive:true});writeFileSync(resolve(dir,"license.json"),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify({dependencies:dependencies.length,assets:assetRecords.length,failures},null,2));
process.exitCode=failures.length?1:0;
