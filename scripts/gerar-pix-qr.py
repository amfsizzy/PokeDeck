#!/usr/bin/env python3
"""Gera o QR do Pix do botao "Quer me pagar um cafezinho?" (so no build, o app nao usa biblioteca de QR).
Uso: python scripts/gerar-pix-qr.py            -> escreve docs/pix-qr.png e PokeIdleMulti/hud/pix-qr.svg.txt e CONFERE tudo.
Ferramentas (so de desenvolvimento): segno (BSD-3) para desenhar, opencv (Apache-2.0) para decodificar e conferir.
Payload: Pix estatico (BR Code EMV do Banco Central), sem valor, sem nome nem dado pessoal."""
import os, re, sys

KEY = "cf22bb60-6f2d-406f-b136-7418a74c4c54"
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(os.path.dirname(os.path.dirname(RAIZ)), "docs")


def crc16(s: str) -> str:
    c = 0xFFFF
    for b in s.encode("ascii"):
        c ^= b << 8
        for _ in range(8):
            c = ((c << 1) ^ 0x1021) & 0xFFFF if c & 0x8000 else (c << 1) & 0xFFFF
    return f"{c:04X}"


def tlv(i: str, v: str) -> str:
    return f"{i}{len(v):02d}{v}"


def payload(key: str) -> str:
    conta = tlv("00", "br.gov.bcb.pix") + tlv("01", key)
    corpo = (tlv("00", "01") + tlv("01", "11") + tlv("26", conta) + tlv("52", "0000") + tlv("53", "986")
             + tlv("58", "BR") + tlv("59", "PokeDeck") + tlv("60", "BRASIL") + tlv("62", tlv("05", "***")) + "6304")
    return corpo + crc16(corpo)


def main() -> int:
    import segno, cv2, numpy as np
    p = payload(KEY)
    assert crc16("123456789") == "29B1", "CRC16-CCITT-FALSE errado"
    assert crc16(p[:-4]) == p[-4:]
    qr = segno.make(p, error="m", micro=False)
    os.makedirs(DOCS, exist_ok=True)
    png = os.path.join(DOCS, "pix-qr.png")
    qr.save(png, scale=10, border=4)
    mx = [[1 if c else 0 for c in row] for row in qr.matrix]
    k = len(mx)
    d = "".join(f"M{x + 2} {y + 2}h1v1h-1z" for y in range(k) for x in range(k) if mx[y][x])
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {k + 4} {k + 4}" shape-rendering="crispEdges">'
           f'<rect width="100%" height="100%" fill="#fff"/><path d="{d}" fill="#000"/></svg>')
    with open(os.path.join(RAIZ, "PokeIdleMulti", "hud", "pix-qr.svg.txt"), "w", encoding="ascii") as f:
        f.write(svg)
    # conferir: decodificar o PNG e o SVG renderizado (via matriz) e comparar com o payload
    det = cv2.QRCodeDetector()
    img = cv2.imread(png)
    got, _, _ = det.detectAndDecode(img)
    assert got == p, f"PNG decodificado difere: {got!r}"
    m = [[1 if c else 0 for c in row] for row in qr.matrix]
    n = len(m)
    q = 6
    big = np.full(((n + 8) * q, (n + 8) * q), 255, np.uint8)
    for y in range(n):
        for x in range(n):
            if m[y][x]:
                big[(y + 4) * q:(y + 5) * q, (x + 4) * q:(x + 5) * q] = 0
    got2, _, _ = det.detectAndDecode(cv2.cvtColor(big, cv2.COLOR_GRAY2BGR))
    assert got2 == p, "matriz decodificada difere"
    print("payload", p)
    print("crc", p[-4:], "| png", png, "| modulos", n, "| decodificado: igual")
    return 0


if __name__ == "__main__":
    sys.exit(main())
