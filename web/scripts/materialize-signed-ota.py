"""Embed the exact OTA payload already published for this APK, rather than rebuilding stale web assets."""
import base64, hashlib, json, pathlib, re, subprocess, sys
if len(sys.argv) != 5:
    raise SystemExit("usage: materialize-signed-ota.py COMMIT DIST EXPECTED_REVISION NATIVE_VERSION")
ref, dst, expected, native = sys.argv[1], pathlib.Path(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
if not re.fullmatch(r'[0-9a-f]{40}',ref): raise ValueError("need immutable OTA branch commit")
def git_object(path): return subprocess.check_output(['git','show',f'{ref}:{path}'])
wrapper = json.loads(git_object('version.json'))
payload = base64.b64decode(wrapper['payload'],validate=True)
signature = base64.b64decode(wrapper['signature'],validate=True)
m=json.loads(payload)
assert m['schema']==1 and m['channel']=='student' and m['appId']=='com.studentiraq.app.capacitorpreview'
assert m['displayRevision']==expected and m['nativeMin']<=native<=m['nativeMax']
assert 1 <= len(m['files']) <= 3000 and 1 <= m['sequence'] < 2**53
paths=set()
total=0
assert not dst.exists() or (dst.is_dir() and not dst.is_symlink() and not any(dst.iterdir())), 'dist must be empty'
dst.mkdir(parents=True,exist_ok=True)
for f in m['files']:
    path,sha,size=f['path'],f['sha256'],f['bytes']
    assert re.fullmatch(r'[A-Za-z0-9_.@/+-]{1,200}',path) and all(p not in ('','.','..') for p in path.split('/')) and path not in paths
    assert re.fullmatch(r'[0-9a-f]{64}',sha) and isinstance(size,int) and 0<=size<=24*1024*1024
    paths.add(path); total+=size
    assert total<=80*1024*1024
    data=git_object('objects/'+sha)
    assert len(data)==size and hashlib.sha256(data).hexdigest()==sha, path
    target=dst/path
    target.parent.mkdir(parents=True,exist_ok=True)
    target.write_bytes(data)
meta=json.loads((dst/'student-ota-meta.json').read_text())
assert 'index.html' in paths and meta['displayRevision']==expected and meta['sequence']==m['sequence'] and meta['channel']==m['channel'] and meta['appId']==m['appId']
assert hashlib.sha256((dst/'chat-dictionary.json').read_bytes()).hexdigest()==meta['dictionarySha256'] and len(json.loads((dst/'chat-dictionary.json').read_bytes()))==5000
# Verification is completed against the existing APK signing certificate below, before Gradle may assemble.
root=pathlib.Path(__import__('os').environ.get('RUNNER_TEMP','/tmp'))
(root/'student-embedded-ota-payload.json').write_bytes(payload)
(root/'student-embedded-ota-signature.txt').write_text(wrapper['signature'])
print(f'OTA {expected}, sequence {m["sequence"]}, {len(paths)} verified content objects, {total} bytes, signature length {len(signature)}')
