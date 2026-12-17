"""Verify public assets only. Never sign in or send a bot command."""
import re
from subprocess import check_output
from urllib.parse import urljoin


def fetch(url):
    return check_output(["curl", "-fsSL", "--max-time", "15", url], text=True)


for host in ("hris.thenextperience.com", "tnghris-omega.vercel.app"):
    origin = "https://" + host
    shell = fetch(origin + "/deliverables")
    entry = re.search(r'src="(/assets/[^"]+\.js)"', shell).group(1)
    source = fetch(origin + entry)
    assert 'path:"deliverables"' in source
    chunk = re.search(r'["\'](?:\./|/?assets/)?(DeliverablesPage-[\w-]+\.js)["\']', source).group(1)
    page = fetch(urljoin(origin + entry, chunk))
    assert '/connectdeliverables@TNGHRIS_BOT' in page
    assert 'Compliance by employee' in page and 'No pending items' in page
    print(host, chunk, flush=True)
