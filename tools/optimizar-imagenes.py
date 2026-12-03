"""Audita, depura y optimiza las imágenes de assets/products.

Sin opciones solo informa: rutas de imagen del catálogo, archivos faltantes y archivos sin uso.
Con --apply hace los cambios:
  1. borra de assets/products lo que el catálogo no usa;
  2. convierte el resto a WebP (máximo 800 px, calidad 80) y quita el original;
  3. actualiza data/catalog.json con las nuevas rutas y deja constancia de la modificación
     en los créditos de las fotos que tienen atribución.

Uso (desde la carpeta del proyecto, con Pillow instalado: pip install pillow):
    python tools\\optimizar-imagenes.py
    python tools\\optimizar-imagenes.py --apply
"""

import argparse
import json
import os
import sys
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "data" / "catalog.json"
PRODUCTS = ROOT / "assets" / "products"
PREFIX = "assets/products/"
EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
MAX_SIDE = 800
QUALITY = 80
MODIFICATION_NOTE = "Imagen optimizada (WebP, hasta 800 px) por Favela Almacén."


def local_references(catalog):
    """Devuelve (producto, campo, índice, ruta) de cada imagen local del catálogo."""
    for product in catalog["products"]:
        if isinstance(product.get("image"), str) and product["image"].startswith(PREFIX):
            yield product, "image", None, product["image"]
        for index, path in enumerate(product.get("imageGallery") or []):
            if isinstance(path, str) and path.startswith(PREFIX):
                yield product, "imageGallery", index, path


def convert(source, target):
    with Image.open(source) as opened:
        image = ImageOps.exif_transpose(opened)
        image.load()
    if image.mode not in ("RGB", "RGBA"):
        has_alpha = image.mode in ("P", "LA", "PA") or "transparency" in image.info
        image = image.convert("RGBA" if has_alpha else "RGB")
    if image.mode == "RGBA" and image.getchannel("A").getextrema()[0] == 255:
        image = image.convert("RGB")
    resized = max(image.size) > MAX_SIDE
    image.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
    temporary = target.with_name(target.name + ".tmp")
    image.save(temporary, "WEBP", quality=QUALITY, method=6)
    return temporary, resized


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="aplica los cambios; sin esta opción solo informa")
    apply = parser.parse_args().apply

    raw = CATALOG.read_text(encoding="utf-8", newline="")
    newline = "\r\n" if "\r\n" in raw else "\n"
    catalog = json.loads(raw)
    references = list(local_references(catalog))
    files = {path.name.lower(): path for path in PRODUCTS.iterdir() if path.is_file()}

    used, missing, mismatched = {}, [], []
    for product, _field, _index, path in references:
        name = path[len(PREFIX):]
        found = files.get(name.lower())
        if found is None:
            missing.append((product["id"], path))
        elif found.name != name:
            mismatched.append((product["id"], path, found.name))
        else:
            used[found.name.lower()] = found
    unused = sorted((path for key, path in files.items() if key not in used), key=lambda path: path.name)

    print(f"Productos: {len(catalog['products'])} | referencias locales: {len(references)} | archivos usados: {len(used)}")
    print(f"Archivos en assets/products: {len(files)} | sin uso: {len(unused)} "
          f"({sum(path.stat().st_size for path in unused) / 1048576:.1f} MB)")
    not_webp = sum(1 for path in used.values() if path.suffix.lower() != ".webp")
    print(f"Faltantes: {len(missing)} | mayúsculas distintas: {len(mismatched)} | usados que no son .webp: {not_webp}")
    for product_id, path in missing:
        print(f"FALTA: {path} (producto {product_id})")
    for product_id, path, actual in mismatched:
        print(f"MAYÚSCULAS DISTINTAS: {path} -> {actual} (producto {product_id})")
    if missing or mismatched:
        sys.exit("Corregí las referencias del catálogo antes de continuar; no se cambió nada.")

    unsupported = [path.name for path in unused if path.suffix.lower() not in EXTENSIONS]
    if unsupported:
        sys.exit(f"Hay archivos que no son imágenes compatibles: {unsupported}. No se cambió nada.")

    final_names = {}
    for path in used.values():
        stem = path.stem.lower()
        if stem in final_names:
            sys.exit(f"{path.name} y {final_names[stem]} tendrían el mismo nombre .webp; no se cambió nada.")
        final_names[stem] = path.name
    if not apply:
        print("Modo informe: ejecutá con --apply para borrar los archivos sin uso y convertir a WebP.")
        return

    before = sum(path.stat().st_size for path in used.values())
    for path in unused:
        path.unlink()
    print(f"Borrados {len(unused)} archivos sin uso.")

    renamed, optimized, kept = {}, set(), []
    for path in sorted(used.values(), key=lambda item: item.name):
        target = path.with_suffix(".webp")
        temporary, resized = convert(path, target)
        if path.suffix.lower() == ".webp" and not resized and temporary.stat().st_size >= path.stat().st_size * 0.9:
            temporary.unlink()
            kept.append(path.name)
            continue
        os.replace(temporary, target)
        if target != path:
            path.unlink()
            renamed[PREFIX + path.name] = PREFIX + target.name
        optimized.add(PREFIX + target.name)

    for product, field, index, path in references:
        new_path = renamed.get(path, path)
        if field == "image":
            product["image"] = new_path
        else:
            product["imageGallery"][index] = new_path
    for product in catalog["products"]:
        credit = product.get("credit")
        images = [product.get("image"), *(product.get("imageGallery") or [])]
        if credit and any(image in optimized for image in images) and MODIFICATION_NOTE not in credit.get("changes", ""):
            credit["changes"] = f"{credit.get('changes', '').strip()} {MODIFICATION_NOTE}".strip()
    CATALOG.write_text(json.dumps(catalog, indent=2, ensure_ascii=False).replace("\n", newline) + newline,
                       encoding="utf-8", newline="")

    after_files = {path.name for path in PRODUCTS.iterdir() if path.is_file()}
    broken = [path for _p, _f, _i, path in local_references(catalog) if path[len(PREFIX):] not in after_files]
    after = sum((PRODUCTS / name).stat().st_size for name in after_files)
    print(f"Convertidas: {len(renamed)} | reoptimizadas .webp: {len(optimized) - len(renamed)} | .webp ya óptimas: {len(kept)}")
    print(f"Tamaño de lo usado: {before / 1048576:.1f} MB -> {after / 1048576:.1f} MB | archivos: {len(after_files)}")
    if broken:
        sys.exit(f"Referencias rotas tras la conversión: {broken}")
    print("Todas las rutas del catálogo apuntan a archivos existentes.")


if __name__ == "__main__":
    main()
