"""Verify public production chunks without accessing employee data."""
import re
from subprocess import check_output
from urllib.parse import urljoin


def fetch(url):
    return check_output(["curl", "-fsSL", "--max-time", "15", url], text=True)


for host in ("hris.thenextperience.com", "tnghris-omega.vercel.app"):
    origin = "https://" + host
    entry = re.search(r'src="(/assets/[^"]+\.js)"', fetch(origin)).group(1)
    bundle = fetch(origin + entry)
    for component, marker in [("EmployeeList", "Entire authorized masterlist"), ("EmployeeProfile", "employee_recruitment_records"), ("Offers", "link_employee_hire")]:
        name = re.search(r'["\'](?:\./|/?assets/)?(' + component + r'-[\w-]+\.js)["\']', bundle).group(1)
        chunk = fetch(urljoin(origin + entry, name))
        assert marker in chunk, (host, component, marker)
    print(host, entry, "has the employee directory, profile and offer updates", flush=True)
