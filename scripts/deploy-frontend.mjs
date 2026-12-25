import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const bucket = 'saferoad-frontend-minhaj-2026'
const productionUrl = 'https://dffr1mmanslff.cloudfront.net/'
const lastPublishedFiles = new Set(['favicon.svg', 'index.html'])
const contentTypes = new Map([
  ['.avif', 'image/avif'],
  ['.css', 'text/css; charset=utf-8'],
  ['.eot', 'application/vnd.ms-fontobject'],
  ['.gif', 'image/gif'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json'],
  ['.map', 'application/json'],
  ['.otf', 'font/otf'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.ttf', 'font/ttf'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.webmanifest', 'application/manifest+json'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.xml', 'application/xml; charset=utf-8'],
])
const assetPathPattern =
  /\.(?:avif|css|eot|gif|html|ico|jpe?g|js|json|otf|png|svg|ttf|wasm|webmanifest|webp|woff2?)(?:[?#].*)?$/i

function digest(contents) {
  return createHash('sha256').update(contents).digest('hex')
}

async function listFiles(directory = dist) {
  const entries = await readdir(directory, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const absolutePath = path.join(directory, entry.name)
      if (entry.isDirectory()) return listFiles(absolutePath)
      if (!entry.isFile()) {
        throw new Error(`Unexpected non-file output in dist: ${path.relative(dist, absolutePath)}`)
      }
      return [absolutePath]
    }),
  )
  return nested.flat().sort()
}

async function getBuildFiles() {
  const files = await listFiles()
  if (files.length === 0) throw new Error('The dist directory is empty.')
  for (const name of lastPublishedFiles) {
    if (!files.includes(path.join(dist, name))) {
      throw new Error(`Required production file is missing: ${name}`)
    }
  }
  return files
}

function contentTypeFor(filePath) {
  const extension = path.extname(filePath).toLowerCase()
  const contentType = contentTypes.get(extension)
  if (!contentType) throw new Error(`No production MIME type is configured for ${extension || '(no extension)'}.`)
  return contentType
}

function findLocalReferences(filePath, contents) {
  const sourcePath = path.relative(dist, filePath).split(path.sep).join('/')
  const sourceUrl = new URL(sourcePath, productionUrl)
  const references = new Set()
  const text = contents.toString('utf8')
  const candidates = []
  const extension = path.extname(filePath).toLowerCase()
  if (extension === '.html') {
    for (const [, , value] of text.matchAll(/\b(?:src|href|poster|srcset)\s*=\s*(["'])(.*?)\1/gi)) {
      candidates.push(...value.split(',').map((item) => item.trim().split(/\s+/, 1)[0]))
    }
  } else if (extension === '.css') {
    for (const [, value] of text.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) candidates.push(value.trim())
    for (const [, , value] of text.matchAll(/@import\s+(?:url\(\s*)?(["'])(.*?)\1\s*\)?/gi)) {
      candidates.push(value.trim())
    }
  } else if (extension === '.js') {
    for (const [, , value] of text.matchAll(/new\s+URL\(\s*(["'])([^"']+)\1\s*,\s*import\.meta\.url\s*\)/g)) {
      candidates.push(value)
    }
    for (const [, , value] of text.matchAll(/\bimport\s*\(\s*(["'])([^"']+)\1\s*\)/g)) candidates.push(value)
    for (const [, , value] of text.matchAll(/\bimport\s+(?:[^'"]*?\sfrom\s*)?(["'])([^"']+)\1/g)) candidates.push(value)
    for (const [, , value] of text.matchAll(/\bexport\s+[^'"]*?\sfrom\s*(["'])([^"']+)\1/g)) candidates.push(value)
  }

  for (const candidate of candidates) {
    const reference = candidate.replace(/[),.;]+$/, '')
    if (!assetPathPattern.test(reference)) continue
    if (reference.startsWith('//') && !reference.startsWith(`//${new URL(productionUrl).host}/`)) continue
    if (/^[a-z][a-z\d+.-]*:/i.test(reference) && !reference.startsWith(productionUrl)) continue

    let resolvedUrl
    try {
      resolvedUrl = new URL(reference, sourceUrl)
    } catch {
      throw new Error(`Invalid generated asset reference in ${sourcePath}.`)
    }
    if (resolvedUrl.origin !== new URL(productionUrl).origin) continue

    let referencePath
    try {
      referencePath = decodeURIComponent(resolvedUrl.pathname).replace(/^\/+/, '')
    } catch {
      throw new Error(`Invalid encoded asset reference in ${sourcePath}.`)
    }
    const target = path.resolve(dist, referencePath)
    const relativeTarget = path.relative(dist, target)
    if (relativeTarget.startsWith(`..${path.sep}`) || relativeTarget === '..') {
      throw new Error(`Asset reference escapes dist in ${sourcePath}.`)
    }
    references.add(target)
  }
  return references
}

async function validateBuild() {
  const files = await getBuildFiles()
  const availableFiles = new Set(files)
  const references = new Set()
  for (const filePath of files) {
    contentTypeFor(filePath)
    if (!['.css', '.html', '.js', '.json'].includes(path.extname(filePath).toLowerCase())) continue
    const contents = await readFile(filePath)
    for (const reference of findLocalReferences(filePath, contents)) {
      if (!availableFiles.has(reference)) {
        throw new Error(`Generated asset reference does not exist in ${path.relative(dist, filePath)}: ${path.relative(dist, reference)}`)
      }
      references.add(reference)
    }
  }
  console.log(`Validated ${references.size} generated local asset references across ${files.length} files.`)
  return files
}

async function aws(args) {
  try {
    const { stdout } = await execFileAsync('aws', args, { cwd: root, maxBuffer: 10 * 1024 * 1024 })
    return stdout
  } catch (error) {
    const detail = error.stderr?.toString().trim()
    throw new Error(`AWS CLI command failed${detail ? `: ${detail}` : '.'}`)
  }
}

function s3Key(filePath) {
  return path.relative(dist, filePath).split(path.sep).join('/')
}

async function upload(filePath) {
  const key = s3Key(filePath)
  const contents = await readFile(filePath)
  const cacheControl = key.startsWith('assets/')
    ? 'public,max-age=31536000,immutable'
    : 'public,max-age=3600'
  await aws([
    's3',
    'cp',
    filePath,
    `s3://${bucket}/${key}`,
    '--content-type',
    contentTypeFor(filePath),
    '--cache-control',
    cacheControl,
    '--metadata',
    `sha256=${digest(contents)}`,
    '--no-progress',
  ])
}

async function verifyS3Object(filePath) {
  const key = s3Key(filePath)
  const [contents, metadataJson, localStat] = await Promise.all([
    readFile(filePath),
    aws(['s3api', 'head-object', '--bucket', bucket, '--key', key, '--output', 'json']),
    stat(filePath),
  ])
  const metadata = JSON.parse(metadataJson)
  if (metadata.ContentLength !== localStat.size || metadata.Metadata?.sha256 !== digest(contents)) {
    throw new Error(`Uploaded object integrity check failed for ${key}.`)
  }
  const actualType = metadata.ContentType?.split(';', 1)[0].trim().toLowerCase()
  const expectedType = contentTypeFor(filePath).split(';', 1)[0].trim().toLowerCase()
  if (actualType !== expectedType) throw new Error(`Uploaded object MIME type check failed for ${key}.`)
}

async function uploadAssets() {
  const files = await validateBuild()
  const assets = files.filter((filePath) => !lastPublishedFiles.has(s3Key(filePath)))
  for (const filePath of assets) await upload(filePath)
  for (const filePath of assets) await verifyS3Object(filePath)
  console.log(`Uploaded and verified ${assets.length} assets in S3; entrypoint files remain unpublished.`)
}

async function publishEntrypoints() {
  const files = await validateBuild()
  for (const name of ['favicon.svg', 'index.html']) {
    const filePath = files.find((candidate) => s3Key(candidate) === name)
    await upload(filePath)
  }
  console.log('Published favicon.svg and index.html after asset verification.')
}

function isHtmlResponse(response, contents) {
  const type = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  return type === 'text/html' || /^\s*(?:<!doctype\s+html|<html\b)/i.test(contents.toString('utf8', 0, 256))
}

async function verifyProductionFile(filePath) {
  const key = s3Key(filePath)
  const url = new URL(key, productionUrl)
  const response = await fetch(url)
  const body = Buffer.from(await response.arrayBuffer())
  const extension = path.extname(filePath).toLowerCase()
  if (!response.ok) throw new Error(`Production request failed for ${key}: HTTP ${response.status}.`)
  if (['.js', '.mjs'].includes(extension) && isHtmlResponse(response, body)) {
    throw new Error(`JavaScript request returned an HTML fallback: ${key}.`)
  }
  if (isHtmlResponse(response, body) && extension !== '.html') {
    throw new Error(`Asset request returned an HTML fallback: ${key}.`)
  }
  const actualType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  const expectedType = contentTypeFor(filePath).split(';', 1)[0].trim().toLowerCase()
  if (actualType !== expectedType) {
    throw new Error(`Production MIME type check failed for ${key}: expected ${expectedType}, received ${actualType ?? 'none'}.`)
  }
  const localContents = await readFile(filePath)
  if (digest(body) !== digest(localContents)) throw new Error(`Production content integrity check failed for ${key}.`)
}

async function verifyProduction() {
  const files = await validateBuild()
  for (const filePath of files) await verifyProductionFile(filePath)
  console.log(`Production verification passed for HTML and all ${files.length - 1} assets.`)
}

const commands = new Map([
  ['validate', validateBuild],
  ['upload-assets', uploadAssets],
  ['publish-entrypoints', publishEntrypoints],
  ['verify-production', verifyProduction],
])
const command = commands.get(process.argv[2])
if (!command) {
  throw new Error('Usage: node scripts/deploy-frontend.mjs <validate|upload-assets|publish-entrypoints|verify-production>')
}
await command()
