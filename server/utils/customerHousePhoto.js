const multer = require('multer');
const { randomUUID } = require('crypto');
const path = require('path');
const fs = require('fs/promises');

// Outside the public images directory; photos are served only through JWT-protected routes.
const uploads = process.env.NODE_ENV === 'test' && process.env.CUSTOMER_TEST_PHOTO_DIR
  ? process.env.CUSTOMER_TEST_PHOTO_DIR : path.resolve(__dirname, '../uploads');
const PHOTO_DIRECTORY = path.join(uploads, 'customer-house-photos');
const BIN_PHOTO_DIRECTORY = path.join(uploads, 'customer-bin-photos');
const validKey = (key) => typeof key === 'string' && /^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(key);
const photoPath = (key, directory = PHOTO_DIRECTORY) => validKey(key) ? path.join(directory, key) : null;
const photoUpload = (files) => multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files, fields: 25, fieldSize: 4096, parts: 25 + files + 1 },
  fileFilter: (req, file, callback) => callback(['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype) ? null : new Error('Use a JPG, PNG or WebP photo.'), true),
});
const upload = photoUpload(1).single('housePhoto');
const draftUpload = photoUpload(1).single('photo');
const customerUpload = photoUpload(2).fields([{ name: 'housePhoto', maxCount: 1 }, { name: 'binPhoto', maxCount: 1 }]);

const imageType = (buffer) => {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { extension: 'jpg', mime: 'image/jpeg' };
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { extension: 'png', mime: 'image/png' };
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return { extension: 'webp', mime: 'image/webp' };
  return null;
};

const receiveHousePhoto = (req, res, next) => upload(req, res, (error) => {
  if (error) return res.status(400).json({ code: 2, message: error.code === 'LIMIT_FILE_SIZE' ? 'The house photo must be no larger than 5 MB.' : 'Unable to accept the upload. Use one JPG, PNG or WebP photo up to 5 MB.' });
  if (req.file && !imageType(req.file.buffer)) return res.status(400).json({ code: 2, message: 'This file is not a supported image. Use a valid JPG, PNG or WebP photo.' });
  return next();
});

const receiveCustomerPhotos = (req, res, next) => customerUpload(req, res, (error) => {
  if (error) return res.status(400).json({ code: 2, message: 'Use one JPG, PNG or WebP per photo field, up to 5 MB each.' });
  for (const [field, label] of [['housePhoto', 'House / frontage'], ['binPhoto', 'Bin']]) {
    const file = req.files?.[field]?.[0];
    if (file && !imageType(file.buffer)) return res.status(400).json({ code: 2, message: `${label} photo must be a valid JPG, PNG or WebP.` });
  }
  return next();
});

const receiveDraftPhoto = (req, res, next) => draftUpload(req, res, (error) => {
  if (error || !req.file || !imageType(req.file.buffer)) {
    return res.status(400).json({ code: 2, message: 'Choose one valid JPG, PNG or WebP photo up to 5 MB.' });
  }
  return next();
});

async function removePhoto(key, directory = PHOTO_DIRECTORY) {
  const filename = photoPath(key, directory);
  if (!filename) return;
  try { await fs.unlink(filename); } catch (error) {
    if (error.code !== 'ENOENT') console.warn('An unused customer photo could not be removed.');
  }
}

async function storePhoto(file, directory = PHOTO_DIRECTORY) {
  const type = imageType(file.buffer);
  if (!type) throw new Error('Unsupported image.');
  const key = `${randomUUID()}.${type.extension}`;
  await fs.mkdir(directory, { recursive: true });
  try { await fs.writeFile(photoPath(key, directory), file.buffer, { flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') await removePhoto(key, directory); throw error; }
  return { key, mime: type.mime };
}

module.exports = { receiveHousePhoto, receiveCustomerPhotos, receiveDraftPhoto, storePhoto, removePhoto, photoPath, BIN_PHOTO_DIRECTORY };
