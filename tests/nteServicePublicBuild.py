"""Check the public app shell and dashboard bundle without opening an HR session."""
import re
from subprocess import check_output
from urllib.parse import urljoin

def fetch(url):
    return check_output(["curl", "--fail", "--silent", "--show-error", "--location",
                         "--max-time", "15", url], text=True)

for host in ("tnghris-omega.vercel.app", "hris.thenextperience.com"):
    origin = "https://" + host
    html = fetch(origin + "/")
    entry = re.search(r'src="(/assets/[^"]+\.js)"', html)
    if not entry:
        raise RuntimeError(f"{host} did not return the HRIS app shell")
    print(f"{host} public entry: {entry[1]}", flush=True)
    url = origin + entry[1]
    bundle = fetch(url)
    candidates = re.findall(r'["\'](?:\./|/?assets/)?((?:Dashboard|PersonalServiceAction)-[\w-]+\.js)["\']', bundle)
    sources = [bundle]
    for name in sorted(set(candidates)):
        sources.append(fetch(urljoin(url, name)))
    if not any("Change assignee" in code and "Refresh assignments" in code for code in sources):
        raise RuntimeError(f"{host} is serving {entry[1]} without the assignment dashboard update")
    print(f"{host} serves the updated assignment dashboard in build {entry[1]}")
