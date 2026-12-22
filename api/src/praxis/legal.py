"""Privacy policy and terms of use, public pages required by Google's OAuth consent
screen (Google Cloud project "Praxis", used by the backups: docs/backups.md)."""

from html import escape

from fastapi import FastAPI
from fastapi.responses import HTMLResponse

PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} - Praxito</title>
<style>
body{{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem}}
</style>
</head><body><h1>{title}</h1>{body}<p><a href="/">Praxito</a></p></body></html>"""

PRIVACY = """
<p>Praxito is a personal task manager run by its owner for their own use. It has one
user, its owner. No one else can sign in.</p>
<h2>Data</h2>
<p>Praxito stores the tasks, projects and labels that its user enters, their GitHub account
identifier and login, and the sessions and tokens needed to sign in. The data is stored on
a server rented by its user and is never sold, shared or used for advertising.</p>
<h2>Google user data</h2>
<p>Praxito uses the Google Drive API with the <code>drive.file</code> permission only, to
upload daily backups of its own database and attached files to its user's Google Drive and
to delete backups older than ten days. It can only see the folders and files it created itself.
It reads no other Google data. The use of information received from Google APIs adheres
to the Google API Services User Data Policy, including the Limited Use requirements.</p>
<h2>Revoking access</h2>
<p>Access to Google Drive can be revoked at any time at
<a href="https://myaccount.google.com/connections">myaccount.google.com/connections</a>.</p>
<h2>Contact</h2>
<p>The owner of Praxito can be reached by opening an issue at
<a href="https://github.com/ndebras/praxito/issues">github.com/ndebras/praxito/issues</a>.</p>
"""

TERMS = """
<p>Praxito is a personal application, run by its owner for their own use only. It is
not offered to the public: sign-in is limited to its owner's GitHub account.</p>
<p>It is provided as is, without any warranty.</p>
<p>See also the <a href="/privacy">privacy policy</a>.</p>
"""


def page(title: str, body: str) -> HTMLResponse:
    return HTMLResponse(PAGE.format(title=escape(title), body=body))


def install_legal(app: FastAPI) -> None:
    @app.get("/privacy", include_in_schema=False)
    def privacy() -> HTMLResponse:
        return page("Privacy policy", PRIVACY)

    @app.get("/terms", include_in_schema=False)
    def terms() -> HTMLResponse:
        return page("Terms of use", TERMS)
