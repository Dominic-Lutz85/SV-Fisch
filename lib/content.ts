import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";

/*
 * ZWEI FORMATE IM ORDNER content/, und das hat einen Grund:
 *
 * Die Dateien, die unter /admin bearbeitet werden (vorstand, sponsoren,
 * termine und galerie), haben ihre Liste unter
 * einem Schluessel: { "eintraege": [...] } bzw. { "alben": [...] }. Die
 * Redaktionsoberflaeche kann keine Liste auf oberster Ebene schreiben, das
 * ist bei Decap und Sveltia seit Jahren offen. Ohne den Schluessel haette
 * das erste Speichern die Datei zerlegt.
 *
 * Die Dateien, die NUR der Rueckfall fuer FuPa sind (spielplan, tabelle,
 * kader), bleiben eine Liste auf oberster Ebene. Sie werden nie von Hand
 * bearbeitet, und ihre Form spiegelt das, was aus der Schnittstelle kommt.
 */
import vorstandData from "@/content/vorstand.json";
import sponsorenData from "@/content/sponsoren.json";
import tabelleData from "@/content/tabelle.json";
import spielplanData from "@/content/spielplan.json";
import termineData from "@/content/termine.json";
import galerieData from "@/content/galerie.json";
import meldungenData from "@/content/meldungen.json";

import type {
  VorstandsMitglied,
  Sponsor,
  Spieler,
  TabellenZeile,
  Spiel,
  Termin,
  NewsArtikel,
  NewsFrontmatter,
  GalerieAlbum,
  Meldung,
} from "@/types/content";
import { normalizeAssetPath } from "@/lib/utils";

const NEWS_DIR = path.join(process.cwd(), "content", "news");

export function getVorstand(): VorstandsMitglied[] {
  return vorstandData.eintraege as VorstandsMitglied[];
}

/*
 * Die Felder, ohne die eine Sponsorenkachel falsch aussieht oder falsch
 * aussagt. url fehlt bewusst: ohne Internetseite wird die Kachel ein div
 * statt eines Links, das ist ein gueltiger Zustand.
 */
const SPONSOR_PFLICHT = [
  "name",
  "stufe",
  "logo",
  "breite",
  "hoehe",
  "beschreibung",
  "ort",
] as const;

export function getSponsoren(): Sponsor[] {
  /*
   * WARUM HIER GEPRUEFT WIRD UND NICHT IM TYP: "as Sponsor[]" prueft nichts.
   * Es sagt TypeScript nur, es solle glauben, dass die JSON-Datei passt.
   * Gemessen am 25.09.2026: ort wurde im Typ zur Pflicht, eine Anschrift
   * testweise aus content/sponsoren.json geloescht, und der Build lief
   * trotzdem gruen durch. Auf der Seite haette die Kachel eine leere
   * Ortszeile gezeigt.
   *
   * Deshalb die Pruefung beim Laden. Sie laeuft beim Bauen, weil die Seiten
   * vorab erzeugt werden, und ein Fehler hier bricht den Build ab.
   */
  const eintraege = sponsorenData.eintraege as Record<string, unknown>[];
  for (const eintrag of eintraege) {
    const fehlend = SPONSOR_PFLICHT.filter(
      (feld) => eintrag[feld] === undefined || eintrag[feld] === ""
    );
    if (fehlend.length > 0) {
      throw new Error(
        `content/sponsoren.json: Bei "${eintrag.name ?? "(ohne Namen)"}" ` +
          `fehlt ${fehlend.join(", ")}. Die Anschrift steht im Impressum ` +
          `der Firma, die Beschreibung auf ihrer Internetseite.`
      );
    }
  }

  return (eintraege as unknown as Sponsor[]).map((s) => ({
    ...s,
    logo: normalizeAssetPath(s.logo)!,
  }));
}

export function getTabelle(): TabellenZeile[] {
  return [...(tabelleData as TabellenZeile[])].sort((a, b) => a.platz - b.platz);
}

export function getSpielplan(): Spiel[] {
  return [...(spielplanData as Spiel[])].sort(
    (a, b) => new Date(a.datum).getTime() - new Date(b.datum).getTime()
  );
}

/**
 * Heutiges Datum als "JJJJ-MM-TT" in der Ortszeit des Vereins.
 *
 * Bewusst über Intl und nicht über new Date(): Der Server kann in UTC laufen,
 * dann liegt Mitternacht zwei Stunden daneben und ein Sonntagsspiel wäre am
 * Sonntagabend noch "kommend" oder am Samstagabend schon "vergangen". Das Format
 * JJJJ-MM-TT lässt sich direkt mit dem Feld `datum` vergleichen, ohne Rechnerei.
 */
export function heuteInDeutschland(jetzt: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(jetzt);
}

/*
 * WICHTIG für alle, die hier etwas ändern: Ob ein Spiel kommend oder vergangen
 * ist, wird ausschließlich aus dem DATUM abgeleitet, nie aus dem Feld `gespielt`.
 *
 * Vorher stand hier `filter((s) => !s.gespielt)`. Damit hing die Startseite an
 * einem Haken, den jemand nach jedem Spieltag von Hand umlegen musste. Am
 * 02.09.2026 standen deshalb unter der Überschrift "Nächste Spiele" drei
 * Partien vom 16., 23. und 30. August, alle längst gespielt. Niemand hatte
 * etwas falsch eingetragen, es hatte nur niemand nachgepflegt. Ein Datum
 * veraltet nicht, ein Haken schon.
 */

export function getKommendeSpiele(
  spiele: Spiel[],
  anzahl = 3,
  heute: string = heuteInDeutschland()
): Spiel[] {
  // spiele kommt aus getSpielplan() bereits aufsteigend sortiert
  return spiele.filter((s) => s.datum >= heute).slice(0, anzahl);
}

/** Vergangene Spiele, das jüngste zuerst. Auch die ohne eingetragenes Ergebnis. */
export function getVergangeneSpiele(
  spiele: Spiel[],
  heute: string = heuteInDeutschland()
): Spiel[] {
  return spiele.filter((s) => s.datum < heute).reverse();
}

export function getLetzteErgebnisse(
  spiele: Spiel[],
  anzahl = 3,
  heute: string = heuteInDeutschland()
): Spiel[] {
  return getVergangeneSpiele(spiele, heute).slice(0, anzahl);
}

/*
 * Die Meldungen fuer den Aushang, gefiltert nach dem heutigen Tag.
 *
 * Die Pruefung der Form steht hier und nicht in einem eigenen Waechter:
 * Eine kaputte Meldung soll den Build abbrechen und nicht still
 * verschwinden. Auf einem Aushang steht die Absage eines Spiels, und die
 * darf nicht wegen eines Tippfehlers im Datum unsichtbar sein.
 *
 * Sortiert wird Dringendes nach vorn, danach das, was zuerst ablaeuft.
 * Mehr als zwei werden nicht gezeigt: Sind es mehr, stimmt die Auswahl
 * nicht, und dann ist der Aushang ein zweiter Nachrichtenkanal geworden.
 */
export function getMeldungen(heute: string = heuteInDeutschland()): Meldung[] {
  const alle = meldungenData as Meldung[];

  for (const m of alle) {
    const fehler: string[] = [];
    if (!m.id) fehler.push("id fehlt");
    if (m.stufe !== "dringend" && m.stufe !== "hinweis")
      fehler.push(`stufe ist "${m.stufe}", erlaubt sind dringend und hinweis`);
    if (!m.text?.trim()) fehler.push("text fehlt");
    for (const feld of ["von", "bis"] as const) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(m[feld] ?? ""))
        fehler.push(`${feld} ist kein Datum im Format JJJJ-MM-TT`);
    }
    if (m.von && m.bis && m.von > m.bis) fehler.push("von liegt nach bis");
    if (fehler.length > 0) {
      throw new Error(
        `content/meldungen.json, Eintrag "${m.id ?? "ohne id"}": ` +
          fehler.join("; ") +
          ". Das Format steht in types/content.ts bei Meldung."
      );
    }
  }

  return alle
    .filter((m) => m.von <= heute && m.bis >= heute)
    .sort((a, b) => {
      if (a.stufe !== b.stufe) return a.stufe === "dringend" ? -1 : 1;
      return a.bis < b.bis ? -1 : 1;
    })
    .slice(0, 2);
}

export function getTermine(): Termin[] {
  return [...(termineData.eintraege as Termin[])].sort(
    (a, b) => new Date(a.datum).getTime() - new Date(b.datum).getTime()
  );
}

export function getNaechsterTermin(): Termin | undefined {
  const jetzt = Date.now();
  return getTermine().find((t) => new Date(t.datum).getTime() >= jetzt);
}

const PUBLIC_DIR = path.join(process.cwd(), "public");

/** Liegt die Datei wirklich unter /public? */
export function bildVorhanden(src: string): boolean {
  if (!src.startsWith("/")) return true; // externe Adresse, können wir nicht prüfen
  return fs.existsSync(path.join(PUBLIC_DIR, src.replace(/^\//, "")));
}

/*
 * Galerie mit Existenzprüfung.
 *
 * Anlass: In galerie.json standen die Alben "Vereinsfeste" und "Bambini in
 * Aktion" mit Bildpfaden, zu denen es keine Dateien gab. Auf der
 * veröffentlichten Seite standen dadurch graue Kästen, in denen der Alt-Text
 * zu lesen war, wörtlich "[Platzhalter – Datei ersetzen]".
 *
 * Ein fehlendes Bild wird deshalb hier ausgesiebt statt kaputt angezeigt, und
 * beim Bauen einmal gemeldet, damit es nicht still verschwindet. Ein Album ohne
 * ein einziges vorhandenes Bild fällt ganz weg: eine leere Überschrift ist
 * ehrlicher als eine Reihe kaputter Kacheln, und besser als beides ist, dass
 * derjenige, der die Bilder nachliefert, es in der Bau-Ausgabe sieht.
 */
export function getGalerie(): GalerieAlbum[] {
  const fehlend: string[] = [];

  const alben = (galerieData.alben as GalerieAlbum[])
    .map((album) => {
      const bilder = album.bilder
        .map((bild) => ({ ...bild, src: normalizeAssetPath(bild.src)! }))
        .filter((bild) => {
          const da = bildVorhanden(bild.src);
          if (!da) fehlend.push(bild.src);
          return da;
        });

      const cover = normalizeAssetPath(album.cover)!;
      return {
        ...album,
        cover: bildVorhanden(cover) ? cover : bilder[0]?.src,
        bilder,
      };
    })
    .filter((album) => album.bilder.length > 0) as GalerieAlbum[];

  if (fehlend.length > 0) {
    console.warn(
      `[Galerie] ${fehlend.length} Bild(er) in content/galerie.json haben keine Datei unter /public und werden nicht angezeigt:` +
        fehlend.map((f) => `
  ${f}`).join("")
    );
  }

  return alben;
}

/*
 * Das Datum eines Beitrags als "JJJJ-MM-TT", egal wie es in der Datei steht.
 *
 * WARUM DAS NOETIG IST: Am 29.11.2026 legte die Redaktion den ersten
 * Beitrag ueber /admin an, und der Bau brach mit "RangeError: Invalid time
 * value" in der Sitemap ab. Das Datumsfeld hatte nur ein Anzeigeformat
 * (DD.MM.YYYY), und Sveltia nimmt das Anzeigeformat als Speicherformat,
 * solange kein eigenes "format" gesetzt ist. In der Datei stand
 * "13.12.2026", und new Date() kann das nicht lesen.
 *
 * public/admin/config.yml speichert seitdem JJJJ-MM-TT. Diese Funktion
 * faengt trotzdem beide Faelle ab, die noch vorkommen koennen:
 *   - "13.12.2026" aus einer Datei, die vor der Korrektur gespeichert wurde
 *   - ein Date-Objekt, denn YAML liest 2026-12-13 OHNE Anfuehrungszeichen
 *     nicht als Text, sondern als Datum
 * Alles andere bricht mit dem Dateinamen ab statt mit einer Meldung, die
 * auf die Sitemap zeigt, obwohl der Fehler im Beitrag steckt.
 */
function beitragsdatum(wert: unknown, dateiname: string): string {
  let iso: string | undefined;
  if (wert instanceof Date && !Number.isNaN(wert.getTime())) {
    iso = wert.toISOString().slice(0, 10);
  } else if (typeof wert === "string") {
    const text = wert.trim();
    const deutsch = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (deutsch) {
      const [, tag, monat, jahr] = deutsch;
      iso = `${jahr}-${monat.padStart(2, "0")}-${tag.padStart(2, "0")}`;
    } else if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
      iso = text.slice(0, 10);
    }
  }
  if (!iso || Number.isNaN(new Date(iso).getTime())) {
    throw new Error(
      `content/news/${dateiname}: "${String(wert)}" ist kein lesbares Datum. ` +
        `Erwartet wird zum Beispiel 2026-12-13 oder 13.12.2026.`
    );
  }
  return iso;
}

export function getAllNews(): NewsArtikel[] {
  if (!fs.existsSync(NEWS_DIR)) return [];

  const dateien = fs.readdirSync(NEWS_DIR).filter((f) => f.endsWith(".md"));

  const artikel = dateien.map((dateiname) => {
    const rohtext = fs.readFileSync(path.join(NEWS_DIR, dateiname), "utf8");
    const { data, content } = matter(rohtext);
    const frontmatter = data as NewsFrontmatter;
    /*
     * Der Slug kommt aus dem Dateinamen, wenn im Kopf der Datei keiner
     * steht.
     *
     * WARUM: Der Slug ist der Teil der Adresse hinter /aktuelles/. Er ist
     * ein technisches Detail, und wer im Verein einen Artikel schreibt,
     * soll ihn weder kennen noch eintippen muessen. Die Redaktions-
     * oberflaeche unter /admin legt die Datei nach dem Titel an, damit
     * stimmt der Dateiname immer.
     *
     * Ein Slug im Kopf der Datei schlaegt den Dateinamen trotzdem. Sonst
     * waere jede Adresse eines bestehenden Artikels davon abhaengig, dass
     * niemand die Datei umbenennt, und eine Adresse, die einmal geteilt
     * wurde, darf nicht ins Leere laufen.
     */
    return {
      ...frontmatter,
      slug: frontmatter.slug || dateiname.replace(/\.md$/, ""),
      date: beitragsdatum(frontmatter.date, dateiname),
      teaserbild: normalizeAssetPath(frontmatter.teaserbild),
      content,
    };
  });

  return artikel.sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );
}

export function getNewsBySlug(slug: string): NewsArtikel | undefined {
  return getAllNews().find((a) => a.slug === slug);
}

export function getNewsByKategorie(
  kategorie?: string
): NewsArtikel[] {
  const alle = getAllNews();
  if (!kategorie || kategorie === "Alle") return alle;
  return alle.filter((a) => a.kategorie === kategorie);
}
