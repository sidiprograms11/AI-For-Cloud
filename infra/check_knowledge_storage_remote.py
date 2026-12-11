"""Contrôle distant borné : une fixture temporaire, jamais une contribution existante."""

import hashlib
import json
import sys
from uuid import uuid4

import httpx

from supabase import create_client

config = json.load(sys.stdin)
if config.get("url") != "https://qxgingqrkzzqccsluntb.supabase.co" or (
    config.get("allow_fixture") is not True
):
    raise SystemExit("Projet ou procédure de fixture temporaire non autorisé.")
url = config["url"]
admin = create_client(url, config["secret"])
public = create_client(url, config["public"])
tag = str(uuid4())
title = f"Vérification temporaire du stockage {tag}"
content = f"Fixture technique temporaire {tag}, aucune information cloud réelle."
original = (content + "\r\n").encode("utf-8")
file = None
session = None
source_id = None
try:
    link = admin.auth.admin.generate_link(
        {"type": "magiclink", "email": "sidi.gano@efrei.net"}
    )
    session = public.auth.verify_otp(
        {
            "token_hash": link.properties.hashed_token,
            "type": "email",
        }
    ).session
    headers = {
        "apikey": config["public"],
        "Authorization": f"Bearer {session.access_token}",
    }
    base = f"{url}/functions/v1/console-api/internal"
    with httpx.Client(timeout=40) as client:
        response = client.get(f"{base}/me", headers=headers)
        if response.status_code != 200 or response.json().get("role") != "publisher":
            raise SystemExit("Rôle du compte autorisé non confirmé.")
        response = client.post(
            f"{base}/workspace/files",
            content=original,
            headers={
                **headers,
                "Content-Type": "application/octet-stream",
                "X-File-Name": f"verification-{tag}.txt",
            },
        )
        if response.status_code != 201:
            raise SystemExit(
                f"Envoi distant non confirmé : HTTP {response.status_code}"
            )
        file = response.json()
        assert file["sha256"] == hashlib.sha256(original).hexdigest()
        response = client.post(
            f"{base}/workspace/items",
            headers=headers,
            json={
                "kind": "source",
                "provider": "multi",
                "title": title,
                "content": content,
                "url": "",
                "metadata": {"origin": "notes", "family": "Fixture temporaire"},
                "file_id": file["id"],
            },
        )
        if response.status_code != 201:
            raise SystemExit(
                f"Fiche distante non confirmée : HTTP {response.status_code}"
            )
        source_id = response.json()["id"]
        response = client.get(f"{base}/workspace/items/{source_id}", headers=headers)
        assert response.status_code == 200 and response.json()["content"] == content
        assert response.json()["attachment"]["id"] == file["id"]
        response = client.post(
            f"{base}/workspace/items/{source_id}/verify", headers=headers
        )
        assert response.status_code == 200 and response.json()["verified"] is True
        response = client.get(
            f"{base}/workspace/files/{file['id']}/download", headers=headers
        )
        assert response.status_code == 200 and response.content == original
        print(
            "Contrôle distant réussi : original exact, texte, historique et vérification authentifiée."
        )
finally:
    # Seulement les UUID créés par ce contrôle ; jamais de filtre large ni de reset.
    if source_id:
        rows = (
            admin.table("workspace_items")
            .select("id,title,created_by")
            .eq("id", source_id)
            .execute()
            .data
        )
        assert len(rows) == 1 and rows[0]["title"] == title
        assert rows[0]["created_by"] == str(session.user.id)
        for table, column in (
            ("workspace_item_files", "item_id"),
            ("workspace_events", "resource_id"),
            ("workspace_item_history", "item_id"),
            ("workspace_items", "id"),
        ):
            admin.table(table).delete().eq(column, source_id).execute()
    if file:
        assert file["filename"] == f"verification-{tag}.txt"
        admin.storage.from_("knowledge-sources").remove([file["path"]])
        admin.table("workspace_files").delete().eq("id", file["id"]).execute()
    if source_id or file:
        print(
            "Fixture distante supprimée ; les contributions existantes sont conservées."
        )
    if session:
        public.auth.sign_out({"scope": "local"})
    for client in (public, admin):
        client.auth.close()
        client.postgrest.session.close()
