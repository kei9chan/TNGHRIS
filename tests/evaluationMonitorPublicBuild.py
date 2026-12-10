"""Check the public reviews bundle without accessing employee records."""
import re
from subprocess import check_output
from urllib.parse import urljoin

def fetch(url):
    return check_output(["curl","-fsSL","--max-time","15",url],text=True)

for host in ("hris.thenextperience.com","tnghris-omega.vercel.app"):
    origin="https://"+host
    entry=re.search(r'src="(/assets/[^"]+\.js)"',fetch(origin)).group(1)
    name=re.search(r'["\'](?:\./|/?assets/)?(Evaluations-[\w-]+\.js)["\']',fetch(origin+entry)).group(1)
    source=fetch(urljoin(origin+entry,name))
    assert all(s in source for s in ("Employee Evaluations","Completed this month","Employee schedules","Needs attention")), (host,name)
    print(host,name,flush=True)
