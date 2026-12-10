"""Verify the deployed reader without opening any employee's letter."""
import re
from subprocess import check_output
from urllib.parse import urljoin

def fetch(url):
    return check_output(["curl", "-fsSL", "--max-time", "15", url], text=True)

for host in ("hris.thenextperience.com", "tnghris-omega.vercel.app"):
    origin = "https://" + host
    shell = fetch(origin + "/my-recognition/letters/00000000-0000-4000-8000-000000000030")
    entry = re.search(r'src="(/assets/[^"]+\.js)"', shell).group(1)
    source = fetch(origin + entry)
    assert 'my-recognition/letters/:awardId' in source
    chunk = re.search(r'["\'](?:\./|/?assets/)?(RecognitionLetter-[\w-]+\.js)["\']', source).group(1)
    assert 'recipientOnly' in fetch(urljoin(origin + entry, chunk))
    print(host, chunk, flush=True)
