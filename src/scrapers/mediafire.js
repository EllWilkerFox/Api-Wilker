'use strict';

const { fetchText } = require('../lib/http');

const BLOCKED = /file (removed|deleted|blocked)|dangerous file|this file is no longer available|invalid or deleted file/i;

async function download(url) {
  if (!url || !/mediafire\.com/i.test(String(url))) {
    throw new Error('Envia una URL valida de MediaFire.');
  }

  const html = await fetchText(url, {
    timeout: 25000,
    headers: {
      accept: 'text/html,application/xhtml+xml',
      referer: 'https://www.mediafire.com/',
    },
  });

  if (BLOCKED.test(html)) throw new Error('El archivo fue eliminado o bloqueado por MediaFire.');
  if (/Invalid or Deleted File/i.test(html)) throw new Error('Archivo no encontrado (puede haber sido borrado).');

  const linkMatch =
    html.match(/id="downloadButton"[^>]*href="([^"]+)"/i) ||
    html.match(/href="(https?:\/\/download\d+\.mediafire\.com\/[^"]+)"/i) ||
    html.match(/href="(https?:\/\/[^"]*mediafire\.com\/file_premium[^"]+)"/i);

  if (!linkMatch) throw new Error('No se encontro el boton de descarga. Verifica que el enlace sea publico.');

  const nameMatch =
    html.match(/<div class="filename">([^<]+)<\/div>/i) ||
    html.match(/<title>([^<]+)<\/title>/i);
  const sizeMatch =
    html.match(/<span class="file-size">([^<]+)<\/span>/i) ||
    html.match(/\(([\d.]+\s?(?:KB|MB|GB|TB))\)/i);
  const typeMatch = html.match(/<span class="filetype">([^<]+)<\/span>/i) ||
    html.match(/<div class="filetype">([^<]+)<\/div>/i);

  const fileName = nameMatch ? nameMatch[1].trim() : null;

  return {
    fileName,
    size: sizeMatch ? sizeMatch[1].trim() : null,
    type: typeMatch ? typeMatch[1].trim() : null,
    download_url: linkMatch[1].replace(/&amp;/g, '&'),
    page: url,
  };
}

module.exports = { download };
