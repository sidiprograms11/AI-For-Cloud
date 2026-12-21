"""Originaux privés : identité utilisateur pour les règles, clé serveur pour les octets."""

import hashlib
import re
from datetime import UTC, datetime
from urllib.parse import quote, unquote

import httpx
from fastapi import HTTPException, Request, Response
from fastapi.responses import JSONResponse

from app.api.internal import execute_rpc
from app.core.config import get_settings

MAX_FILE_BYTES = 5 * 1024 * 1024


async def limited_bytes(chunks, limit):
    result = bytearray()
    async for chunk in chunks:
        if len(result) + len(chunk) > limit:
            raise HTTPException(413, "Fichier trop volumineux.")
        result.extend(chunk)
    return bytes(result)


class FileStorage:
    def __init__(self, client, transport):
        self.client = client
        self.transport = transport
        settings = get_settings()
        self.url = settings.supabase_url
        self.key = settings.supabase_secret_key

    def rpc(self, action, resource_id=None, payload=None):
        return execute_rpc(
            self.client,
            "knowledge_api",
            {
                "p_action": action,
                "p_id": resource_id,
                "p_payload": payload or {},
            },
        )

    def headers(self):
        if not self.key or self.key.get_secret_value().startswith("replace-"):
            raise HTTPException(503, "Stockage des originaux non configuré côté serveur.")
        key = self.key.get_secret_value()
        return {"apikey": key, "Authorization": f"Bearer {key}", "Cache-Control": "no-store"}

    def object_url(self, file):
        if file["bucket"] != "knowledge-sources" or not re.fullmatch(
            r"workspace/[0-9a-f-]{36}/original\.(txt|md|pdf)", file["path"]
        ):
            raise HTTPException(503, "Référence du fichier incohérente.")
        return f"{self.url}/storage/v1/object/{file['bucket']}/{file['path']}"

    async def inspect(self, file):
        async with self.transport.stream(
            "GET", self.object_url(file), headers=self.headers()
        ) as response:
            if response.status_code in (400, 404):
                check = {"missing": True}
                data = None
            elif response.status_code == 200:
                data = await limited_bytes(response.aiter_bytes(), MAX_FILE_BYTES)
                check = {"sha256": hashlib.sha256(data).hexdigest(), "byte_size": len(data)}
            else:
                raise HTTPException(503, "Lecture de l’original indisponible.")
        response = await self.transport.post(
            f"{self.url}/rest/v1/rpc/knowledge_api",
            headers=self.headers(),
            json={"p_action": "record_check", "p_id": file["id"], "p_payload": check},
        )
        if response.status_code != 200:
            raise HTTPException(503, "Contrôle de l’original indisponible.")
        result = response.json()
        return result, data, result["state"] == "stored"


async def file_route(action: str, resource_id: str | None, request: Request, client):
    try:
        async with httpx.AsyncClient(timeout=30) as transport:
            service = FileStorage(client, transport)
            if action == "upload":
                service.rpc("overview")  # Refuser le non-membre avant lecture du fichier.
                filename = unquote(request.headers.get("x-file-name", ""))
                extension = filename.rsplit(".", 1)[-1].lower()
                if not 1 <= len(filename) <= 200 or re.search(r"[\x00-\x1f/\\]", filename):
                    raise HTTPException(422, "Nom de fichier invalide.")
                if extension not in ("txt", "md", "pdf"):
                    raise HTTPException(422, "Formats acceptés : .txt, .md et .pdf.")
                limit = MAX_FILE_BYTES if extension == "pdf" else 102400
                data = await limited_bytes(request.stream(), limit)
                if not data:
                    raise HTTPException(422, "Fichier vide.")
                if extension == "pdf":
                    if not data.startswith(b"%PDF-"):
                        raise HTTPException(422, "Le fichier ne contient pas un PDF reconnu.")
                else:
                    try:
                        data.decode("utf-8", errors="strict")
                    except UnicodeDecodeError:
                        raise HTTPException(
                            422, "Le fichier doit contenir du texte UTF-8."
                        ) from None
                file = service.rpc(
                    "reserve_file",
                    payload={
                        "filename": filename,
                        "byte_size": len(data),
                        "sha256": hashlib.sha256(data).hexdigest(),
                    },
                )
                response = await transport.post(
                    service.object_url(file),
                    content=data,
                    headers={
                        **service.headers(),
                        "Content-Type": file["mime_type"],
                        "x-upsert": "false",
                    },
                )
                if response.status_code not in (200, 201):
                    raise HTTPException(
                        503, "Envoi de l’original interrompu, sauvegarde non confirmée."
                    )
                result, _, ok = await service.inspect(file)
                if not ok:
                    raise HTTPException(503, "L’original n’a pas passé le contrôle d’intégrité.")
                return JSONResponse(result, status_code=201)
            if action == "download":
                file = service.rpc("get_file", resource_id)
                _, data, ok = await service.inspect(file)
                if not ok or data is None:
                    raise HTTPException(409, "Original absent ou altéré ; téléchargement refusé.")
                filename = quote(file["filename"], safe="")
                return Response(
                    data,
                    media_type=file["mime_type"],
                    headers={
                        "Content-Disposition": f"attachment; filename*=UTF-8''{filename}",
                        "X-Content-Type-Options": "nosniff",
                        "Cache-Control": "no-store",
                    },
                )
            item = service.rpc("inspect_item", resource_id)
            attachment, _, ok = (
                await service.inspect(item["attachment"])
                if item["attachment"]
                else (None, None, None)
            )
            return {
                "item_id": item["id"],
                "revision": item["revision"],
                "text_sha256": item["content_sha256"],
                "text_characters": len(item["content"]),
                "text_verified": item["history_matches"],
                "file_expected": bool(item["metadata"].get("imported_filename")),
                "attachment": attachment,
                "file_verified": ok,
                "verified": item["history_matches"]
                and (ok if attachment else not item["metadata"].get("imported_filename")),
                "checked_at": datetime.now(UTC).isoformat(),
            }
    except httpx.HTTPError:
        raise HTTPException(503, "Stockage temporairement indisponible.") from None
