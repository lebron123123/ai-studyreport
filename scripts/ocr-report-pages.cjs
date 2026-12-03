'use strict';

// Local, explicit-page OCR. Original PDFs are read only; successful pages are durable checkpoints.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const schemaVersion = 'local-report-page-ocr-v1';
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function parsePages(value) {
  if (!/^\d+(,\d+)*$/.test(String(value || ''))) throw new Error('--pages must explicitly list positive PDF page numbers, e.g. 12,30');
  const pages = [...new Set(value.split(',').map(Number))];
  if (pages.some(n => !Number.isSafeInteger(n) || n < 1)) throw new Error('Invalid PDF page number');
  return pages.sort((a, b) => a - b);
}
function localFile(value, label) {
  if (!value || /^(https?:|file:|data:)/i.test(value)) throw new Error(`${label} must be an existing local file`);
  const resolved = fs.realpathSync(value);
  if (!fs.statSync(resolved).isFile()) throw new Error(`${label} is not a file`);
  return resolved;
}
async function hashFile(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function writeAtomic(file, value) {
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.partial`;
  fs.writeFileSync(temporary, value, { flag: 'wx' });
  fs.renameSync(temporary, file);
}
const writeJson = (file, value) => writeAtomic(file, JSON.stringify(value, null, 2) + '\n');
function prepareOutput(output, identity) {
  if (fs.existsSync(output)) {
    if (fs.lstatSync(output).isSymbolicLink() || !fs.statSync(output).isDirectory()) throw new Error('Output must be a regular directory');
    const manifest = path.join(output, 'manifest.json');
    if (!fs.existsSync(manifest)) throw new Error('Existing output has no OCR manifest; use a new directory');
    const previous = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    if (previous.schemaVersion !== schemaVersion || previous.identity !== identity) throw new Error('OCR source/model/settings changed; use a new output directory');
    return previous;
  }
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, '.gitignore'), '*\n', { flag: 'wx' });
  return null;
}
function pathsFor(output, page) {
  const prefix = path.join(output, `page-${String(page).padStart(4, '0')}`);
  return { prefix, png: `${prefix}.png`, text: `${prefix}.txt`, json: `${prefix}.json` };
}
async function readCheckpoint(output, page, identity) {
  const files = pathsFor(output, page);
  if (!fs.existsSync(files.json)) return null;
  const row = JSON.parse(fs.readFileSync(files.json, 'utf8'));
  if (row.schemaVersion !== schemaVersion || row.identity !== identity || row.page !== page || row.status !== 'ocr_candidate') throw new Error(`Page ${page} checkpoint identity mismatch; preserved, not overwritten`);
  if (!fs.existsSync(files.png) || !fs.existsSync(files.text) || await hashFile(files.png) !== row.imageSha256 || await hashFile(files.text) !== row.textSha256 || digest(Buffer.from(row.text, 'utf8')) !== row.textSha256) throw new Error(`Page ${page} checkpoint content mismatch; preserved, not overwritten`);
  return row;
}
async function renderPage(poppler, input, page, dpi, prefix) {
  const args = ['-f', String(page), '-l', String(page), '-singlefile', '-r', String(dpi), '-png', input, prefix];
  return new Promise((resolve, reject) => {
    const child = spawn(poppler, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', data => { stderr = (stderr + data.toString()).slice(-4000); });
    const timer = setTimeout(() => { child.kill(); reject(new Error(`Rendering page ${page} timed out after 120 seconds`)); }, 120000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`Rendering page ${page} failed (${code}): ${stderr}`));
      else resolve(stderr.trim());
    });
  });
}
function parseArguments(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!['--input', '--output', '--pages', '--model', '--poppler', '--dpi', '--psm'].includes(argv[i]) || !argv[i + 1]) throw new Error(`Unsupported/incomplete argument: ${argv[i]}`);
    options[argv[i].slice(2)] = argv[i + 1];
  }
  return options;
}
async function run(options) {
  const start = performance.now();
  const input = localFile(options.input, 'PDF');
  const model = localFile(options.model, 'Chinese OCR model');
  if (path.basename(model) !== 'chi_sim.traineddata') throw new Error('Model filename must be chi_sim.traineddata');
  const poppler = localFile(options.poppler, 'Poppler');
  const pages = parsePages(options.pages);
  if (!options.output || /^(https?:|file:|data:)/i.test(options.output)) throw new Error('--output must name a local directory');
  const output = path.resolve(options.output);
  if (output === path.dirname(input) || output.startsWith(path.dirname(input) + path.sep)) throw new Error('Output cannot be inside the original PDF directory');
  const dpi = Number(options.dpi || 300);
  const psm = Number(options.psm || 3);
  if (!Number.isInteger(dpi) || dpi < 72 || dpi > 600 || !Number.isInteger(psm) || psm < 3 || psm > 13) throw new Error('Invalid DPI or PSM');
  const modulePath = path.resolve(__dirname, '../local-server/node_modules/tesseract.js');
  const engineVersion = JSON.parse(fs.readFileSync(path.join(modulePath, 'package.json'), 'utf8')).version;
  const sourceSha256 = await hashFile(input);
  const modelSha256 = await hashFile(model);
  const settings = { sourceSha256, modelSha256, engine: 'tesseract.js', engineVersion, language: 'chi_sim', oem: 1, psm, dpi, renderer: 'pdftoppm', rendererSha256: await hashFile(poppler), preprocessing: 'none' };
  const identity = digest(JSON.stringify(settings));
  const existing = prepareOutput(output, identity);
  if (!existing) writeJson(path.join(output, 'manifest.json'), { schemaVersion, identity, createdAt: new Date().toISOString(), originalPath: input, originalBytes: fs.statSync(input).size, ...settings, networkUsed: false, automaticApproval: false, trainingStarted: false, originalBinaryCopied: false });
  const rows = [];
  let worker = null;
  let activePage = null;
  let initializationSeconds = 0;
  let failure = null;
  try {
    for (const page of pages) {
      activePage = page;
      const cached = await readCheckpoint(output, page, identity);
      if (cached) {
        rows.push({ page, reused: true, confidence: cached.confidence, renderSeconds: cached.renderSeconds, ocrSeconds: cached.ocrSeconds });
        console.log(JSON.stringify({ page, status: 'checkpoint_reused', confidence: cached.confidence }));
        continue;
      }
      if (!worker) {
        const initStart = performance.now();
        const { createWorker } = require(modulePath);
        // Explicit local langPath + gzip:false never takes Tesseract's default CDN path.
        // Node core and worker are local installed modules; image input below is a Buffer.
        worker = await createWorker('chi_sim', 1, {
          workerPath: path.join(modulePath, 'src/worker-script/node/index.js'),
          langPath: path.dirname(model), cacheMethod: 'none', gzip: false,
          logger: message => { if (message.status === 'recognizing text' && message.progress === 0) console.log(JSON.stringify({ page: activePage, status: 'recognizing' })); },
          errorHandler: () => {}
        });
        await worker.setParameters({ tessedit_pageseg_mode: String(psm), user_defined_dpi: String(dpi), preserve_interword_spaces: '1' });
        initializationSeconds += (performance.now() - initStart) / 1000;
      }
      const files = pathsFor(output, page);
      const renderStart = performance.now();
      const renderWarning = await renderPage(poppler, input, page, dpi, files.prefix);
      const renderSeconds = (performance.now() - renderStart) / 1000;
      const image = fs.readFileSync(files.png);
      const ocrStart = performance.now();
      let timer;
      const recognition = worker.recognize(image, {}, { text: true, tsv: true });
      const { data } = await Promise.race([recognition, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`OCR page ${page} timed out after 180 seconds`)), 180000); })]).finally(() => clearTimeout(timer));
      const ocrSeconds = (performance.now() - ocrStart) / 1000;
      const text = String(data.text || '');
      const row = {
        schemaVersion, identity, page, sourceSha256, imageSha256: digest(image), textSha256: digest(Buffer.from(text, 'utf8')),
        status: 'ocr_candidate', confidence: Number.isFinite(data.confidence) ? data.confidence : null,
        confidenceMeaning: 'Engine confidence, not independently measured accuracy',
        renderSeconds, ocrSeconds, completedAt: new Date().toISOString(), characters: text.length,
        nonWhitespaceCharacters: text.replace(/\s/g, '').length, text, tsv: data.tsv || '',
        warnings: ['OCR is unreviewed. Check names, figures, units, tables and reading order against the original.', ...(renderWarning ? [renderWarning] : []), ...(!text.trim() ? ['No text recognized; manual review required.'] : [])],
        approved: false, sourceVerified: false
      };
      writeAtomic(files.text, text);
      // Commit record last; interrupted pages without this record will be retried only on explicit rerun.
      writeJson(files.json, row);
      rows.push({ page, reused: false, confidence: row.confidence, renderSeconds, ocrSeconds, characters: row.characters });
      console.log(JSON.stringify({ page, status: row.status, confidence: row.confidence, renderSeconds, ocrSeconds, characters: row.characters }));
    }
  } catch (error) {
    failure = error;
  } finally {
    if (worker) await worker.terminate();
  }
  const sourceHashVerifiedAfterRead = await hashFile(input) === sourceSha256;
  const summary = { schemaVersion, identity, requestedPages: pages, rows, initializationSeconds, totalSeconds: (performance.now() - start) / 1000, sourceHashVerifiedAfterRead, failed: Boolean(failure), error: failure ? String(failure.message || failure) : null, automaticApproval: false, networkUsed: false };
  const runFile = `run-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.json`;
  writeJson(path.join(output, runFile), summary);
  if (!sourceHashVerifiedAfterRead) throw new Error('Original file hash changed during processing; results require investigation');
  if (failure) throw failure;
  return summary;
}
module.exports = { parsePages, hashFile, prepareOutput, readCheckpoint, writeJson, pathsFor, digest, schemaVersion, run };
if (require.main === module) run(parseArguments(process.argv.slice(2))).then(summary => console.log(JSON.stringify(summary))).catch(error => { console.error(error.message || String(error)); process.exitCode = 1; });
