"""Sending account emails (the six-digit code, and a button that opens Alice) over Cloudflare Email Service or any
SMTP provider.

Cloudflare Email Service (the one this app is set up for): onboard your domain under Compute, Email Service,
then set PEAKCUT_CLOUDFLARE_ACCOUNT_ID, PEAKCUT_CLOUDFLARE_API_TOKEN_FILE (a file holding a token with
"Email Sending: Edit") and PEAKCUT_MAIL_FROM ("Alice <hello@yourdomain.com>").

Any other provider works too: set PEAKCUT_SMTP_HOST, PEAKCUT_SMTP_PORT (587 or 465), PEAKCUT_SMTP_USER,
PEAKCUT_SMTP_PASSWORD_FILE and PEAKCUT_MAIL_FROM. Cloudflare's own SMTP is smtp.mx.cloudflare.net:465 with the
user "api_token" and the token as the password.

Without either, nothing is sent: on your own computer the code is shown on the page and printed here, so Alice
still works. On a public site it is never shown or logged."""
import html
import logging
import smtplib
import ssl
import threading
from email.message import EmailMessage
from email.utils import formataddr, getaddresses, make_msgid, parseaddr

import httpx

from . import config

log = logging.getLogger("peakcut.mail")


def cloudflare_ready() -> bool:
    return bool(config.CLOUDFLARE_ACCOUNT and config.cloudflare_token() and config.MAIL_FROM)


def smtp_ready() -> bool:
    return bool(config.SMTP_HOST and config.MAIL_FROM)


def ready() -> bool:
    return cloudflare_ready() or smtp_ready()


LOGO = config.ROOT / "web" / "brand" / "logo-email.png"   # PNG: email apps don't show SVG
LOGO_CID = "peakcut-logo"


def _html(title: str, intro: str, button: str, link: str, outro: str, logo_src: str | None = "cid:" + LOGO_CID,
          code: str | None = None) -> str:
    """The branded email: logo, a white card with the message, a big code when there is one, one big button and a
    quiet footer. Tables and inline styles only, because that is what every email app renders the same way."""
    e = html.escape
    site = config.PUBLIC_URL
    font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
    logo = (f'<tr><td style="padding:0 6px 22px"><a href="{e(site)}" style="text-decoration:none">'
            f'<img src="{e(logo_src)}" width="138" height="38" alt="Alice" '
            f'style="display:block;border:0;width:138px;height:38px"></a></td></tr>') if logo_src else ""
    code_box = (f'<tr><td style="padding-bottom:26px"><div style="font-family:ui-monospace,SFMono-Regular,Menlo,'
                f'Consolas,monospace;font-size:34px;line-height:1.2;font-weight:700;letter-spacing:9px;color:#2A1A12;'
                f'background:#FFF3E8;border:1px solid #F5D9C2;border-radius:12px;padding:18px 10px;text-align:center">'
                f'{e(code)}</div></td></tr>') if code else ""
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><title>{e(title)}</title></head>
<body style="margin:0;padding:0;background:#F4EEEA;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#F4EEEA">{e(intro)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4EEEA"><tr><td align="center" style="padding:36px 14px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
    {logo}
    <tr><td style="background:#ffffff;border-radius:18px;border:1px solid #EAE2DC;padding:36px 34px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr><td style="font-family:{font};font-size:24px;line-height:1.25;font-weight:700;color:#2A1A12;padding-bottom:12px">{e(title)}</td></tr>
        <tr><td style="font-family:{font};font-size:16px;line-height:1.65;color:#5A4A40;padding-bottom:28px">{e(intro)}</td></tr>
        {code_box}
        <tr><td style="padding-bottom:28px">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:12px;background:#FF8B33">
            <a href="{e(link)}" style="display:inline-block;padding:14px 28px;font-family:{font};font-size:16px;font-weight:700;color:#2A1A12;text-decoration:none;border-radius:12px">{e(button)}</a>
          </td></tr></table></td></tr>
        <tr><td style="font-family:{font};font-size:14px;line-height:1.6;color:#7A6A60;padding-bottom:22px">{e(outro)}</td></tr>
        <tr><td style="border-top:1px solid #EFE8E3;padding-top:18px;font-family:{font};font-size:12px;line-height:1.6;color:#9C8A7E">
          Button not working? Copy this link into your browser:<br><a href="{e(link)}" style="color:#A9480A;word-break:break-all">{e(link)}</a></td></tr>
      </table></td></tr>
    <tr><td align="center" style="padding:24px 10px 0;font-family:{font};font-size:12px;line-height:1.7;color:#9C8A7E">
      You're getting this because of your Alice account. We only email you about your account.<br>
      <a href="{e(site)}" style="color:#7A6A60;text-decoration:underline">Alice</a> &nbsp;·&nbsp;
      <a href="{e(site)}/privacy" style="color:#7A6A60;text-decoration:underline">Privacy</a> &nbsp;·&nbsp;
      <a href="{e(site)}/terms" style="color:#7A6A60;text-decoration:underline">Terms</a></td></tr>
  </table></td></tr></table></body></html>"""


def preview(title="Confirm your email", intro="Enter this code to finish setting up your Alice account. It also signs you in.",
            button="Open Alice and enter the code", link=None, outro=None, code="123456") -> str:
    """The same email for viewing in a browser: the logo is inlined so it shows without an email app."""
    import base64
    data = "data:image/png;base64," + base64.b64encode(LOGO.read_bytes()).decode() if LOGO.is_file() else ""
    outro = outro or "The code lasts 10 minutes and works once. If you didn't ask to join Alice, ignore this email."
    return _html(title, intro, button, link or config.PUBLIC_URL + "/login", outro, logo_src=data, code=code)


def _plain(title: str, intro: str, button: str, link: str, outro: str, code: str | None = None) -> str:
    bits = [title, "", intro, ""]
    if code:
        bits += [f"Your code: {code}", ""]
    bits += [f"{button}: {link}", "", outro]
    return "\n".join(bits)


def _cloudflare_send(to: str, subject: str, html_body: str, text: str):
    """One email through Cloudflare Email Service. Raises with the reason when it is refused."""
    r = httpx.post(f"{config.CLOUDFLARE_API}/accounts/{config.CLOUDFLARE_ACCOUNT}/email/sending/send",
                   json={"to": to, "from": config.MAIL_FROM, "subject": subject, "html": html_body, "text": text},
                   headers={"Authorization": f"Bearer {config.cloudflare_token()}"}, timeout=20)
    try:
        body = r.json()
    except ValueError:
        body = {}
    if r.status_code != 200 or not body.get("success"):
        raise RuntimeError(f"HTTP {r.status_code} {str(body.get('errors') or r.text)[:200]}")


def _deliver(to: str, subject: str, title: str, intro: str, button: str, link: str, outro: str,
             code: str | None = None) -> bool:
    """Send in the background. Returns False when no mail service is set up (the code and link go to the log)."""
    if [a for _n, a in getaddresses([to])] != [to]:   # one address only: never mail someone the address list sneaks in
        log.warning("Not sending %r: %r is not a single email address", subject, to)
        return False
    if not ready():
        if config.HTTPS:      # a real site: a sign-in code must never sit in a log file
            log.warning("Email not set up, so nothing was sent: %s", subject)
        else:                 # on your own computer the code is printed so you can use it
            print(f"[Alice mail] {subject} for {to}: {('code ' + code + ' — ') if code else ''}{link}", flush=True)
        return False

    if cloudflare_ready():
        # Cloudflare fetches the logo from the site itself, so it is only shown when the site has a real address.
        logo = config.PUBLIC_URL + "/brand/logo-email.png" if config.HTTPS else None
        html_body = _html(title, intro, button, link, outro, logo_src=logo, code=code)

        def cloudflare_work():
            try:
                _cloudflare_send(to, subject, html_body, _plain(title, intro, button, link, outro, code))
            except Exception as e:  # noqa: BLE001
                log.error("Could not send %r to %s: %s", subject, to, e)
                print(f"[Alice mail] could not send {subject!r} to {to}: {e}", flush=True)

        threading.Thread(target=cloudflare_work, daemon=True).start()
        return True

    msg = EmailMessage()
    name, addr = parseaddr(config.MAIL_FROM)
    msg["From"] = formataddr((name or "Alice", addr))
    msg["To"] = to
    msg["Subject"] = subject
    msg["Message-ID"] = make_msgid(domain=addr.split("@")[-1] if "@" in addr else None)
    msg.set_content(_plain(title, intro, button, link, outro, code) + "\n")
    msg.add_alternative(_html(title, intro, button, link, outro, code=code), subtype="html")
    if LOGO.is_file():   # the logo travels inside the email, so it shows without loading anything from the web
        msg.get_payload()[1].add_related(LOGO.read_bytes(), maintype="image", subtype="png", cid=f"<{LOGO_CID}>",
                                         filename="peakcut.png", disposition="inline")

    def work():
        try:
            if config.SMTP_PORT == 465:
                with smtplib.SMTP_SSL(config.SMTP_HOST, 465, context=ssl.create_default_context(), timeout=20) as s:
                    if config.SMTP_USER:
                        s.login(config.SMTP_USER, config.smtp_password())
                    s.send_message(msg)
            else:
                with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=20) as s:
                    s.starttls(context=ssl.create_default_context())
                    if config.SMTP_USER:
                        s.login(config.SMTP_USER, config.smtp_password())
                    s.send_message(msg)
        except Exception as e:  # noqa: BLE001
            log.error("Could not send %r to %s: %s", subject, to, e)
            print(f"[Alice mail] could not send {subject!r} to {to}: {e}", flush=True)

    threading.Thread(target=work, daemon=True).start()
    return True


def send(to: str, subject: str, title: str, intro: str, button: str, link: str, outro: str) -> bool:
    return _deliver(to, subject, title, intro, button, link, outro)


def send_otp(to: str, code: str, purpose: str, minutes: int) -> bool:
    """The one email that proves the address: a six-digit code, how long it lasts, and what to do if it was not
    asked for. Signing up and resetting a password use the same template, with the right wording."""
    if purpose == "reset":
        subject, title, intro = "Reset your Alice password", "Reset your password", \
            "Someone asked to reset the password for this Alice account. If that was you, enter this code in the Alice tab you have open."
        outro = ("If you didn't ask to reset your password, ignore this email: your password stays the same and "
                 "nobody can use this code without it.")
    else:
        subject, title, intro = "Your Alice confirmation code", "Confirm your email", \
            "Enter this code to finish setting up your Alice account. It also signs you in."
        outro = ("If you didn't ask to join Alice, ignore this email: no account is usable until this code is "
                 "entered, and the code works once.")
    return _deliver(to, subject, title, intro, "Open Alice and enter the code", config.PUBLIC_URL + "/login",
                    f"{outro} The code lasts {minutes} minutes.", code=code)
