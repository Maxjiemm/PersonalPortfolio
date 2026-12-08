/**
 * Drop-in Termux Gateway Express route for chunked (>90 MB) file uploads.
 * Matches ~/nas-gateway/server.js (requireProjectAuth, NAS_BASE_DIR, req.project.folder, withFtp).
 * Streams chunks together on phone storage without holding large videos in RAM,
 * then streams directly to the Buffalo NAS via withFtp().
 */
export const TERMUX_CHUNK_UPLOAD_SNIPPET = `// === Chunked Upload Route (>90 MB files) ===
(() => {
  const _fs = require('fs');
  const _os = require('os');
  const _path = require('path');
  const _multer = require('multer');

  const _chunkUpload = _multer({
    dest: _path.join(_os.tmpdir(), 'nas-chunks-in'),
    limits: { fileSize: 32 * 1024 * 1024 },
  });

  app.post('/api/upload-chunk', requireProjectAuth, _chunkUpload.single('chunk'), async (req, res) => {
    const uploadId = String(req.body.uploadId || '').toLowerCase();
    const chunkIndex = Number(req.body.chunkIndex);
    const totalChunks = Number(req.body.totalChunks);

    if (!/^[a-f0-9]{16,40}$/.test(uploadId) || !req.file) {
      if (req.file) _fs.rmSync(req.file.path, { force: true });
      return res.status(400).json({ error: 'Invalid chunk payload' });
    }
    if (
      !Number.isInteger(chunkIndex) ||
      !Number.isInteger(totalChunks) ||
      chunkIndex < 0 ||
      chunkIndex >= totalChunks ||
      totalChunks > 300
    ) {
      _fs.rmSync(req.file.path, { force: true });
      return res.status(400).json({ error: 'Invalid chunk index' });
    }

    const subFolder = sanitizeRelPath(req.body.folder || '');
    const safeFileName = sanitizeSegment(req.body.filename || 'upload.bin');
    const sessionDir = _path.join(_os.tmpdir(), 'nas-chunk-sessions', uploadId);
    _fs.mkdirSync(sessionDir, { recursive: true });
    const partPath = _path.join(sessionDir, \`part-\${String(chunkIndex).padStart(5, '0')}\`);
    try {
      _fs.renameSync(req.file.path, partPath);
    } catch {
      _fs.copyFileSync(req.file.path, partPath);
      _fs.rmSync(req.file.path, { force: true });
    }

    if (chunkIndex < totalChunks - 1) {
      return res.json({ ok: true, completed: false, receivedChunks: chunkIndex + 1, totalChunks });
    }

    const assembledPath = _path.join(sessionDir, safeFileName);
    try {
      const out = _fs.createWriteStream(assembledPath);
      for (let i = 0; i < totalChunks; i++) {
        const p = _path.join(sessionDir, \`part-\${String(i).padStart(5, '0')}\`);
        await new Promise((resolve, reject) => {
          const rs = _fs.createReadStream(p);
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

      const targetDir = \`\${process.env.NAS_BASE_DIR}/\${req.project.folder}\${subFolder ? '/' + subFolder : ''}\`;
      await withFtp(async (client) => {
        await client.ensureDir(targetDir);
        await client.uploadFrom(assembledPath, \`\${targetDir}/\${safeFileName}\`);
      }, 180000);

      const stat = _fs.statSync(assembledPath);
      res.status(201).json({
        ok: true,
        success: true,
        completed: true,
        filename: safeFileName,
        relativePath: subFolder ? \`\${subFolder}/\${safeFileName}\` : safeFileName,
        sizeBytes: stat.size,
      });
    } catch (err) {
      console.error('[upload-chunk]', err);
      res.status(500).json({ error: err?.message || 'Chunk assembly or FTP upload failed' });
    } finally {
      _fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });
})();
// === End Chunked Upload Route ===`;
