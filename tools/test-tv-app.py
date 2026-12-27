#!/usr/bin/env python3
"""Percorre a app Android num emulador de Android TV só com as teclas do comando.

Faz de servidor da licença, do portal e de uma lista Xtream, para não tocar nos dados reais.
O APK tem de ser compilado por tools/build-tv-test.sh, que troca a chave pública da licença.
Uso: test-tv-app.py APK CHAVE_PRIVADA.pem VIDEO.ts VIDEO.mp4 PASTA_DAS_IMAGENS
"""
import base64, json, pathlib, re, struct, subprocess, sys, threading, time
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

APK, KEY, LIVE, MOVIE, SHOTS = sys.argv[1:6]
APP, PORT = "pt.novoiptv.app", 18080
requests = []
passed_checks = []


def b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def licence(device_id):
    payload = json.dumps({"device_id": device_id, "status": "active", "trial": False,
                          "expires_at": int((time.time() + 86400 * 30) * 1000)}).encode()
    signature = subprocess.run(["openssl", "dgst", "-sha256", "-sign", KEY], input=payload,
                               capture_output=True, check=True).stdout
    return {"payload": b64(payload), "signature": b64(signature)}


def catalogue(path):
    now = int(time.time())
    if "_categories" in path:
        return [{"category_id": "1", "category_name": "Portugal"}]
    if "get_live_streams" in path:
        return [{"num": i, "name": f"Canal {i}", "stream_id": i, "category_id": "1"} for i in range(1, 151)]
    if "get_vod_streams" in path:
        return [{"num": i, "name": f"Filme {i}", "stream_id": i, "category_id": "1",
                 "container_extension": "mp4"} for i in range(1, 41)]
    if "get_series" in path:
        return []
    if "get_vod_info" in path:
        return {"info": {"plot": "Sinopse."}}
    if "get_short_epg" in path:
        text = base64.b64encode(b"Programa").decode()
        return {"epg_listings": [{"title": text, "description": text,
                                  "start_timestamp": str(now - 600), "stop_timestamp": str(now + 3000)}]}
    return {"user_info": {"auth": 1, "exp_date": str(now + 86400 * 90)}, "server_info": {}}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args): pass

    def reply(self, value):
        body = json.dumps(value).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or "{}")
        self.reply(licence(body.get("device_id", "")) if "/api/device/" in self.path else {"token": "teste"})

    def do_GET(self):
        match = re.match(r"bytes=(\d+)-", self.headers.get("Range", ""))
        start = int(match.group(1)) if match else 0
        requests.append((self.path, start))
        if self.path.startswith(("/live/", "/movie/")):
            data = pathlib.Path(LIVE if self.path.startswith("/live/") else MOVIE).read_bytes()
            self.send_response(206 if match else 200)
            if match:
                self.send_header("Content-Range", f"bytes {start}-{len(data) - 1}/{len(data)}")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(len(data) - start))
            self.end_headers()
            try:
                self.wfile.write(data[start:])
            except OSError:
                self.close_connection = True
        elif self.path.startswith("/api/app/playlists"):
            self.reply({"playlists": [{"id": "teste", "name": "Lista de teste", "type": "xtream", "active": True,
                                       "server": f"http://127.0.0.1:{PORT}", "username": "u", "password": "p"}]})
        elif self.path.startswith("/api/"):
            self.reply({"status": "subscribed"})
        else:
            self.reply(catalogue(self.path))


def adb(*args, check=True):
    return subprocess.run(["adb", *args], capture_output=True, text=True, check=check, timeout=120).stdout


def key(*names):
    for name in names:
        adb("shell", "input", "keyevent", f"KEYCODE_{name}")
        time.sleep(0.4)


def screen():
    adb("shell", "rm", "-f", "/sdcard/ui.xml", check=False)
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", check=False)
    try:
        root = ET.fromstring(adb("exec-out", "cat", "/sdcard/ui.xml", check=False))
    except ET.ParseError:
        return "", ""
    words = lambda node: " | ".join(filter(None, ((n.get("text") or n.get("content-desc")) for n in node.iter())))
    focused = [node for node in root.iter("node") if node.get("focused") == "true"]
    return words(root), words(focused[-1]) if focused else ""


def report(name, passed, detail):
    shot = pathlib.Path(SHOTS, re.sub(r"\W+", "-", name.lower()) + ".png")
    shot.write_bytes(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout)
    line = f"{name}: {detail}"[:900].replace("\n", " ")
    print(("OK " if passed else "FALHOU ") + line, flush=True)
    if passed:
        passed_checks.append(line[:160])
        return
    print(f"::error title=Falhou::{line}")
    summary()
    sys.exit(1)


def summary():
    # O GitHub só guarda 10 avisos por passo, por isso vão todos juntos num.
    print(f"::notice title={len(passed_checks)} verificações passaram::" + "%0A".join(passed_checks), flush=True)


def expect(name, wanted, where="focus", seconds=30):
    end = time.time() + seconds
    while True:
        text, focus = screen()
        found = re.search(wanted, focus if where == "focus" else text)
        if found or time.time() > end:
            report(name, bool(found), f"foco: {focus}" + ("" if found else f" · ecrã: {text}"))
            return
        time.sleep(1)


def expect_request(name, path, since=0, offset=False, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        for address, start in requests[since:]:
            if address.startswith(path) and (start > 0 or not offset):
                report(name, True, f"{address} (a partir do byte {start})")
                return
        time.sleep(0.3)
    report(name, False, str(requests[since:][-6:]))


def frame():
    """Cores de uma grelha de pontos no meio do ecrã, onde passa o vídeo de teste."""
    raw = subprocess.run(["adb", "exec-out", "screencap"], capture_output=True, timeout=60).stdout
    width, height = struct.unpack("<II", raw[:8])
    pixels = raw[len(raw) - width * height * 4:]
    return [tuple(pixels[(y * width + x) * 4:(y * width + x) * 4 + 3])
            for y in range(height // 5, height * 4 // 5, 6) for x in range(width // 5, width * 4 // 5, 6)]


def expect_video(name, moving, seconds=40):
    # O uiautomator não lê o leitor, que atualiza o tempo sem parar; vê-se a própria imagem.
    end = time.time() + seconds
    while True:
        time.sleep(7)  # os botões escondem-se ao fim de 5 segundos
        first = frame()
        time.sleep(2)
        second = frame()
        colours = len({colour for colour in second if max(colour) - min(colour) > 150})
        changed = sum(max(abs(p - q) for p, q in zip(a, b)) > 40 for a, b in zip(first, second))
        passed = colours >= 4 and (changed > 20) == moving
        if passed or time.time() > end:
            report(name, passed, f"{colours} cores vivas, {changed} de {len(second)} pontos mudaram em 2 s")
            return


def main():
    pathlib.Path(SHOTS).mkdir(parents=True, exist_ok=True)
    threading.Thread(target=ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever, daemon=True).start()
    adb("reverse", f"tcp:{PORT}", f"tcp:{PORT}")
    adb("install", "-r", APK)
    adb("shell", "monkey", "-p", APP, "-c", "android.intent.category.LEANBACK_LAUNCHER", "1")

    expect("Abre pelo ecrã inicial da TV", "TV ao vivo", seconds=90)
    key("DPAD_RIGHT", "DPAD_DOWN", "DPAD_CENTER")
    expect("Listas importa a lista do portal", "Lista de teste", where="text")
    time.sleep(6)  # carrega canais, filmes e séries, e volta às listas
    expect("Depois de carregar, o foco fica na lista", "^Ativa$")
    key("BACK")
    expect("Voltar mantém o botão de onde se saiu", "Listas de reprodução")
    key("DPAD_LEFT")
    expect("Esquerda vai para TV ao vivo", "TV ao vivo")
    key("DPAD_CENTER")
    expect("TV ao vivo começa no primeiro canal", r"Canal 1\b")
    key("DPAD_DOWN", "DPAD_CENTER")
    expect_request("OK pré-visualiza o canal", "/live/u/p/2.")
    expect("O foco fica no canal escolhido", r"Canal 2\b")
    key("DPAD_CENTER")
    time.sleep(6)
    before = len(requests)
    key("DPAD_RIGHT")
    expect_request("Direita muda de canal", "/live/u/p/3.", before)
    key("CHANNEL_UP")
    expect_request("CH+ muda de canal", "/live/u/p/4.", before)
    expect_video("O canal dá imagem", moving=True)
    key("DPAD_CENTER", "DPAD_CENTER")  # o primeiro OK mostra os botões, o segundo carrega em Pausa
    expect_video("OK duas vezes põe em pausa", moving=False)
    key("MEDIA_PLAY")
    expect_video("Play retoma o canal", moving=True)
    key("BACK")
    expect("Voltar fecha o leitor", r"Canal 2\b")
    key("BACK")
    expect("Voltar regressa ao ecrã principal", "TV ao vivo")

    key("DPAD_RIGHT", "DPAD_CENTER")
    expect("Filmes começa na primeira capa", r"(?i)filme 1\b")
    key("DPAD_CENTER")
    expect("O filme começa em Reproduzir", "Reproduzir")
    key("DPAD_CENTER")
    expect_request("O filme abre", "/movie/u/p/1.mp4")
    expect_video("O filme dá imagem", moving=True)
    before = len(requests)
    key("DPAD_RIGHT", "DPAD_RIGHT", "DPAD_RIGHT", "DPAD_RIGHT", "DPAD_RIGHT", "DPAD_RIGHT")
    expect_request("Direita avança o filme", "/movie/u/p/1.mp4", before, offset=True)
    key("MEDIA_STOP")
    expect("Stop fecha o leitor", "Reproduzir")
    key("BACK")
    expect("O foco volta à capa do filme", r"(?i)filme 1\b")
    key("BACK", "DPAD_UP")
    expect("Cima chega aos botões do topo", "Notificações|Portal|Atualizar|Definições|Sair")
    key("BACK")
    expect("Voltar no ecrã principal pergunta antes de sair", "Desejas sair", where="text")

    crashes = adb("logcat", "-b", "crash", "-d")
    report("Sem falhas", APP not in crashes, crashes[-700:] if APP in crashes else "nenhum erro registado")
    summary()


main()
