"""Check the public app shell and dashboard bundle without opening an HR session."""
import re
from urllib.request import urlopen
from urllib.parse import urljoin

def fetch(url):
    with urlopen(url, timeout=15) as response:
        return response.read().decode("utf-8")

for host in ("hris.thenextperience.com", "tnghris-omega.vercel.app"):
    origin = "https://" + host
    html = fetch(origin + "/dashboard")
    entry = re.search(r'src="(/assets/[^"]+\.js)"', html)
    if not entry:
        raise RuntimeError(f"{host} did not return the HRIS app shell")
    url = origin + entry[1]
    bundle = fetch(url)
    candidates = re.findall(r'["\'](?:\./|/?assets/)?((?:Dashboard|PersonalServiceAction)-[\w-]+\.js)["\']', bundle)
    sources = [bundle]
    for name in sorted(set(candidates)):
        sources.append(fetch(urljoin(url, name)))
    if not any("Change assignee" in code and "Refresh assignments" in code for code in sources):
        raise RuntimeError(f"{host} is serving {entry[1]} without the assignment dashboard update")
    print(f"{host} serves the updated assignment dashboard in build {entry[1]}")
