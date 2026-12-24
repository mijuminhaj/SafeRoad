# Run with PowerShell from any directory. No network or AWS access.
$ErrorActionPreference = 'Stop'
$archive = Join-Path $PSScriptRoot 'dist/SafeRoad-Analytics.zip'
$verify = Join-Path (Join-Path $PSScriptRoot '../tmp' | ForEach-Object { [IO.Path]::GetFullPath($_) }) ('SafeRoad-Analytics-' + [guid]::NewGuid().ToString('N'))
$modules = @('analytics.mjs','analytics-domain.mjs','analytics-aggregation.mjs')
New-Item -ItemType Directory -Path (Split-Path $archive) -Force | Out-Null
New-Item -ItemType Directory -Path $verify | Out-Null
Push-Location $PSScriptRoot
try {
  tar.exe -a -cf $archive --exclude=node_modules/.package-lock.json @modules node_modules
  if ($LASTEXITCODE) { throw 'Could not build ZIP' }
  $entries = tar.exe -tf $archive
  if ($LASTEXITCODE) { throw 'Could not list ZIP' }
  foreach ($entry in $entries) {
    if (($entry -notin $modules -and !$entry.StartsWith('node_modules/')) -or
        $entry -match '(^|/)(\.\.|\.env.*|\.aws|credentials)$|\.(pem|key|p12|pfx)$') { throw "Unexpected entry $entry" }
  }
  tar.exe -xf $archive -C $verify
  if ($LASTEXITCODE) { throw 'Could not extract ZIP' }
  foreach ($module in $modules) {
    if ((Get-FileHash $module).Hash -ne (Get-FileHash (Join-Path $verify $module)).Hash) { throw "Mismatch $module" }
  }
  Set-Location -LiteralPath $verify
  @'
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { handler, createAnalyticsHandler } from './analytics.mjs';
assert.equal(typeof handler, 'function');
for (const name of ['@aws-sdk/client-dynamodb', '@aws-sdk/lib-dynamodb']) {
  assert.ok(import.meta.resolve(name).startsWith(pathToFileURL(process.cwd() + '/node_modules/').href));
}
const env = { AWS_REGION:'us-east-1', REPORTS_TABLE:'test', COGNITO_USER_POOL_ID:'us-east-1_mock', COGNITO_APP_CLIENT_ID:'test' };
const run = createAnalyticsHandler({ env, dynamo: { async send({ input }) {
  if (input.IndexName) return { Items: [] };
  throw new Error('Unexpected request');
} } });
assert.equal((await run({})).statusCode, 401);
const result = await run({ version:'2.0', routeKey:'GET /analytics', requestContext:{ http:{ method:'GET' },
  authorizer:{ jwt:{ claims:{ token_use:'access', sub:'mock', client_id:'test', exp: Math.floor(Date.now()/1000)+60,
    iss:'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_mock' } } } } });
assert.equal(result.statusCode, 200);
assert.equal(JSON.parse(result.body).summary.totalReports, 0);
console.log('Standalone import and mocked 401/200 passed');
'@ | node --input-type=module
  if ($LASTEXITCODE) { throw 'Standalone smoke test failed' }
  Get-Item -LiteralPath $archive | Select-Object FullName, Length
  (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
} finally {
  Pop-Location
  # Only remove this invocation's freshly created verification directory.
  $resolved = (Resolve-Path -LiteralPath $verify).Path
  if ($resolved -eq $verify -and (Split-Path $resolved -Leaf) -match '^SafeRoad-Analytics-[0-9a-f]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
