# pip install requests
import os, time, requests

api = "https://api.capsulate.dev/api/v1"
key = os.environ["CAPSULATE_API_KEY"]
s = requests.Session()
s.headers["Authorization"] = f"Bearer {key}"

new = {
    "templateId": "ubuntu-22.04-headless",
    "size": "1c2g",
}
r = s.post(f"{api}/sessions", json=new)
box = r.json()["sessionId"]
url = f"{api}/sessions/{box}"
while s.get(url).json()["status"] != "ACTIVE":
    time.sleep(1)
cmd = {"sessionId": box,
       "cmd": ["uname", "-sr"]}
out = s.post(url + "/exec", json=cmd).json()
print(out["stdout"])
s.delete(url)
