"""Copia únicamente productos, imágenes y créditos del inventario de referencia."""

import argparse
import csv
import hashlib
import json
import shutil
from pathlib import Path, PurePosixPath


ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "data" / "catalog.json"
IMAGE_DIR = ROOT / "assets" / "products"


def product_key(row):
    return tuple(str(row.get(field, "")).strip().casefold() for field in ("title", "brand", "category"))


def main():
    parser = argparse.ArgumentParser(description="Importar una copia del inventario validado de Favela Almacén.")
    parser.add_argument("source", type=Path, help="Carpeta raíz de inventario-almacen-pdf")
    parser.add_argument("--replace", action="store_true", help="Reemplazar el catálogo existente, incluidos sus precios y otros datos")
    args = parser.parse_args()
    if CATALOG.exists() and not args.replace:
        parser.error("Ya existe data/catalog.json. Respaldalo y usá --replace solo si querés reemplazarlo.")

    source = args.source.resolve(strict=True)
    inventory = source / "inventario"
    with (inventory / "inventario-el-hornero.csv").open(encoding="utf-8-sig", newline="") as file:
        rows = list(csv.DictReader(file))
    with (inventory / "respaldo-el-hornero.json").open(encoding="utf-8-sig") as file:
        backup = json.load(file)

    source_products = backup["products"]
    products_by_key = {product_key(product): product for product in source_products}
    if len(products_by_key) != len(source_products) or len(rows) != len(source_products):
        raise ValueError("El CSV y el respaldo no tienen productos únicos y equivalentes.")

    categories = [category["name"] for category in backup["categories"]]
    products = []
    images = {}
    seen = set()
    for row in rows:
        key = product_key(row)
        if key in seen or key not in products_by_key:
            raise ValueError("El CSV contiene un producto repetido o ausente del respaldo.")
        seen.add(key)
        original = products_by_key[key]
        raw_path = row["image_url"]
        image = None
        if raw_path:
            path = PurePosixPath(raw_path)
            parts = path.parts
            allowed_directories = {("inventario", "imagenes"), ("assets", "products")}
            if len(parts) != 3 or parts[:2] not in allowed_directories or parts[2] in (".", ".."):
                raise ValueError(f"Ruta de imagen no permitida: {raw_path}")
            file = (source / Path(*parts)).resolve(strict=True)
            if not file.is_relative_to(source.joinpath(*parts[:2]).resolve()):
                raise ValueError(f"La imagen está fuera del inventario: {raw_path}")
            extension = file.suffix.lower()
            if extension not in (".jpg", ".jpeg", ".png", ".webp"):
                raise ValueError(f"Formato de imagen no admitido: {raw_path}")
            digest = hashlib.sha256(file.read_bytes()).hexdigest()[:24]
            filename = digest + extension
            images[filename] = file
            image = f"assets/products/{filename}"

        illustrative = row["image_illustrative"].strip().lower() == "true"
        has_credit = any(row[field].strip() for field in (
            "image_author", "image_product_url", "image_original_url",
            "image_license", "image_license_url", "image_changes"
        )) or illustrative
        credit = {
            "author": row["image_author"].strip(),
            "productUrl": row["image_product_url"].strip(),
            "imageUrl": row["image_original_url"].strip(),
            "license": row["image_license"].strip(),
            "licenseUrl": row["image_license_url"].strip(),
            "changes": row["image_changes"].strip(),
            "illustrative": illustrative,
        } if has_credit else None
        products.append({
            "id": original["id"],
            "name": row["title"].strip(),
            "brand": row["brand"].strip(),
            "category": row["category"].strip(),
            "image": image,
            "price": None,
            "stock": None,
            "credit": credit,
        })

    if seen != set(products_by_key):
        raise ValueError("Hay productos del respaldo que no aparecen en el CSV.")
    catalog = {
        "schemaVersion": 1,
        "source": "Inventario validado de Favela Almacén",
        "sourceExportedAt": backup["exportedAt"],
        "updatedAt": None,
        "categories": categories,
        "products": products,
    }

    IMAGE_DIR.mkdir(parents=True, exist_ok=True)
    CATALOG.parent.mkdir(parents=True, exist_ok=True)
    for name, file in images.items():
        shutil.copyfile(file, IMAGE_DIR / name)
    with CATALOG.open("w", encoding="utf-8", newline="\n") as file:
        json.dump(catalog, file, ensure_ascii=False, indent=2)
        file.write("\n")
    print(f"Importados {len(products)} productos, {len(categories)} categorías y {len(images)} archivos de imagen.")
    print("Los precios quedaron sin informar; no se modificó la carpeta de origen.")


if __name__ == "__main__":
    main()
