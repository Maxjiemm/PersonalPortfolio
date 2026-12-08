/**
 * Drop-in Termux Gateway Express route for chunked (>90 MB) file uploads.
 * Streams chunks together on phone storage without holding large videos in RAM,
 * then streams directly to the Buffalo NAS via withFtp().
 */
export const TERMUX_CHUNK_UPLOAD_SNIPPET = `// Drop-in chunked upload route for ~/nas-gateway/server.js (enables >90 MB video uploads)
// Uses existing: express, multer, fs, os, path, requireAuth, withFtp
const chunkUpload = multer({
  dest: path.join(os.tmpdir(), 'nas-chunks-in'),
  limits: { fileSize: 32 * 1024 * 1024 },
});

app.post('/api/upload-chunk', requireAuth, chunkUpload.single('chunk'), async (req, res) => {
  const uploadId = String(req.body.uploadId || '').toLowerCase();
  const chunkIndex = Number(req.body.chunkIndex);
  const totalChunks = Number(req.body.totalChunks);
  const folder = String(req.body.folder || '').replace(/^\\/+|\\/+$/g, '');
  const filename = path.basename(String(req.body.filename || 'upload.bin'));

  if (!/^[a-f0-9]{16,40}$/.test(uploadId) || !req.file) {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    return res.status(400).json({ error: 'Invalid chunk payload' });
  }
  if (
    !Number.isInteger(chunkIndex) ||
    !Number.isInteger(totalChunks) ||
    chunkIndex < 0 ||
    chunkIndex >= totalChunks ||
    totalChunks > 100
  ) {
    fs.rmSync(req.file.path, { force: true });
    return res.status(400).json({ error: 'Invalid chunk index' });
  }

  const sessionDir = path.join(os.tmpdir(), 'nas-chunk-sessions', uploadId);
  fs.mkdirSync(sessionDir, { recursive: true });
  const partPath = path.join(sessionDir, \`part-\${String(chunkIndex).padStart(5, '0')}\`);
  fs.renameSync(req.file.path, partPath);

  if (chunkIndex < totalChunks - 1) {
    return res.json({ ok: true, completed: false, receivedChunks: chunkIndex + 1, totalChunks });
  }

  const assembledPath = path.join(sessionDir, filename);
  try {
    const out = fs.createWriteStream(assembledPath);
    for (let i = 0; i < totalChunks; i++) {
      const p = path.join(sessionDir, \`part-\${String(i).padStart(5, '0')}\`);
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(p);
        rs.on('error', reject);
        rs.on('end', resolve);
        rs.pipe(out, { end: false });
      });
    }
    await new Promise((resolve, reject) => {
      out.on('finish', resolve);
      out.on('error', reject);
      out.end();
    });

    const projectRoot = (req.project?.name || process.env.PROJECT_1_NAME || 'photo-delivery').replace(/^\\/+|\\/+$/g, '');
    const remoteDir = folder ? \`/\${projectRoot}/\${folder}\` : \`/\${projectRoot}\`;
    await withFtp(async (client) => {
      await client.ensureDir(remoteDir);
      await client.uploadFrom(assembledPath, filename);
    });

    const stat = fs.statSync(assembledPath);
    res.status(201).json({
      ok: true,
      success: true,
      completed: true,
      filename,
      relativePath: folder ? \`\${folder}/\${filename}\` : filename,
      sizeBytes: stat.size,
    });
  } catch (err) {
    res.status(502).json({ error: err?.message || 'Chunk assembly or FTP upload failed' });
  } finally {
    fs.rmSync(sessionDir, { recursive: true, force: true });
  }
});`;
