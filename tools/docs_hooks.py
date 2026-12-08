# MkDocs hook: names the site after the release it documents, read from VERSION, so the header
# and the browser tab say which version the pages describe, in the local preview as on the site.
import re
from pathlib import Path


def on_config(config):
    version = (Path(config.config_file_path).parent / "VERSION").read_text(encoding="utf-8").strip()
    config.site_name = f"Baltazar Mail {version}"
    return config


# A link to another site opens in a new tab, so the guide stays open beside it: every <a> whose
# href is an absolute http(s) address outside this site, in the pages and in the theme's header
# and navigation alike.
EXTERNAL = re.compile(r'<a\s(?![^>]*\btarget=)([^>]*\bhref="https?://(?!gdevic\.github\.io/baltazar-mail/)[^"]*"[^>]*)>')


def new_tab(match):
    attributes = match.group(1)
    if re.search(r'(^|\s)rel="', attributes):
        attributes = re.sub(r'(^|\s)rel="', r'\1rel="noopener ', attributes, count=1)
    else:
        attributes += ' rel="noopener"'
    return f'<a target="_blank" {attributes}>'


def on_post_page(output, page, config):
    return EXTERNAL.sub(new_tab, output)
