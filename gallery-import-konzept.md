# Feature-Idee: Gallery Crawler & Asset Import

**Status:** Backlog / optionale Erweiterung  
**Priorität:** Offen  
**Zielsystem:** Electron Asset Manager  
**Entscheidung zur Umsetzung:** Noch nicht getroffen

## 1. Zielsetzung

Der Asset Manager soll optional um einen automatisierten Import von Referenzmaterial aus externen Bildquellen erweitert werden. Statt Bilder einzeln herunterzuladen, abzulegen und manuell zu verschlagworten, sollen geeignete Quellen über einen einheitlichen Importprozess angebunden werden können.

Das Feature ist nicht auf Personenreferenzen beschränkt. Es soll grundsätzlich für alle Asset-Typen nutzbar sein, beispielsweise Charaktere, Landschaften, Gebäude, Fahrzeuge und Gegenstände.

Der Import soll ausschließlich für Quellen eingesetzt werden, deren Inhalte automatisiert abgerufen werden können.

## 2. Architektur

Der Crawler soll kein fest auf eine Webseite zugeschnittenes Werkzeug sein, sondern ein optionales Modul eines generischen Import-Services. Neue Quellen können über eigene Source-Adapter ergänzt werden, ohne den restlichen Importprozess zu ändern.

```mermaid
flowchart TD
    UI[Electron Asset Manager] --> API[Import Service]
    API --> A[Source Adapter Registry]
    A --> G[Gallery Adapter]
    A --> W[Website / API Adapter]
    A --> L[Local File Import]
    G --> Q[Persistente Import Queue]
    W --> Q
    L --> Q
    Q --> D[Download / Import Worker]
    D --> V[Validierung und Duplikaterkennung]
    V --> S[Asset Storage + Metadaten]
    S --> T[Optionale Captioning Queue]
    T --> O[Ollama]
    O --> M[Tags und Bildbeschreibung]
    M --> S
```

Die Electron-Oberfläche dient der Konfiguration, Steuerung und Anzeige des Importfortschritts. Netzwerkzugriffe, Dateiverarbeitung und rechenintensive Aufgaben erfolgen außerhalb des Renderer-Prozesses.

## 3. Source-Adapter

Jeder Adapter kapselt die Besonderheiten einer autorisierten Quelle. Die übrigen Komponenten arbeiten mit einem normalisierten Datenmodell.

Mögliche Aufgaben:

- Erkennen von Galerien und Alben sowie deren Metadaten.
- Verarbeitung von Pagination, falls erforderlich.
- Meldung von Änderungen, Fehlern und nicht unterstützten Funktionen.

Beispiel für einen möglichen TypeScript-Vertrag (Entwurf, nicht implementiert):

```ts
interface ImportSourceAdapter {
  readonly id: string;
  supports(source: string): boolean;
  discover(source: string, cursor?: string): Promise<DiscoveryPage>;
}

interface DiscoveryPage {
  items: ImportCandidate[];
  nextCursor?: string;
}

interface ImportCandidate {
  externalId: string;
  sourceUrl: string;
  title?: string;
  albumId?: string;
  albumTitle?: string;
  tags?: string[];
  license?: string;
  mediaType: 'image' | 'video' | 'other';
}
```

Der Vertrag beschreibt die Erkennung und Normalisierung von Importkandidaten. Der tatsächliche Bezug von Dateien erfolgt über die jeweils zulässige Schnittstelle.

## 4. Import- und Download-Queue

Importe werden als persistente Jobs verwaltet. Dadurch muss die Electron-Anwendung nicht dauerhaft geöffnet bleiben, sofern der separate Worker weiterläuft.

Anforderungen:

- Konfigurierbare Parallelität und Abrufintervalle je Quelle.
- Wiederaufnahme nach einem Neustart ohne doppelte Verarbeitung.
- Begrenzte automatische Wiederholungen bei temporären Fehlern mit Backoff.
- Berücksichtigung von HTTP 429 und `Retry-After`, soweit vorhanden.
- Anhalten bei fehlender Berechtigung, Zugriffssperren.
- Manuelles Pausieren, Fortsetzen und Abbrechen von Jobs.
- Anzeige von Fortschritt, Fehlerursache und nächstem zulässigem Ausführungszeitpunkt.

Mögliche Job-Zustände: `queued`, `discovering`, `waiting_for_quota`, `downloading`, `validating`, `completed`, `failed`, `cancelled`.

## 5. Dateiverarbeitung und Duplikaterkennung

- SHA-256 für byteidentische Dateien; Berechnung möglichst während des Imports.
- Optional Perceptual Hashing (pHash) zur Erkennung visuell ähnlicher Bilder, beispielsweise bei anderer Auflösung oder Kompression.
- Prüfung auf gültiges Dateiformat, MIME-Type, Dateigröße und sichere Dateinamen.
- Temporäre Ablage während des Downloads und atomare Übernahme nach erfolgreicher Validierung.
- Thumbnail-Generierung für die Asset-Übersicht.
- Ähnliche Bilder zunächst nur markieren, nicht automatisch löschen. Unterschiedliche Ausschnitte können als Referenzen sinnvoll sein.

## 6. Asset-Integration und Metadaten

Importierte Bilder sollen als Referenzmaterial an bestehende oder neu angelegte Assets angehängt werden können. Assets können weiterhin mehreren Projekten zugeordnet werden. Dieselbe Datei muss dafür nicht mehrfach physisch gespeichert werden.

Pro Medium sollten nach Möglichkeit gespeichert werden:

| Feld | Beschreibung |
|---|---|
| `sourceUrl` | Ursprüngliche Fundstelle |
| `sourceId` / `externalId` | Identifikation innerhalb der Quelle |
| `albumId` / `albumTitle` | Herkunftsalbum, sofern vorhanden |
| `importedAt` | Zeitpunkt des Imports |
| `contentHash` | SHA-256 der Datei |
| `perceptualHash` | Optionaler visueller Hash |
| `storageKey` | Verweis auf den physischen Asset-Speicher |
| `mimeType`, `size`, `width`, `height` | Technische Metadaten |
| `license` / `rightsStatus` | Lizenz bzw. Status der Nutzungsrechte |
| `tags` / `caption` | Manuelle, übernommene oder generierte Verschlagwortung |

Die Metadaten sollten im zentralen Datenmodell des Asset Managers liegen. Die Binärdateien werden im bereits vorgesehenen Asset-Speicher abgelegt, nicht in der Job-Queue oder mehrfach je Projekt. Bei mehreren Fundstellen eines Bildes sollte die Herkunft separat erhalten bleiben.

## 7. Automatisches Captioning und Tagging

Nach erfolgreichem Import kann optional ein separater Batch-Job an Ollama übergeben werden.

## 8. Technologievorschlag

| Technologie | Einsatz |
|---|---|
| TypeScript / Node.js | Import-Service und Worker |
| Cheerio | Parsing statischer HTML-Seiten, sofern zulässig |
| Playwright | Optional für autorisierte, JavaScript-basierte Quellen |
| Undici / Node.js fetch | HTTP-Requests und Datei-Streaming |
| BullMQ + Redis | Persistente Job-Queues, Scheduling und Retry-Verhalten |
| PostgreSQL | Asset-, Quellen- und Importmetadaten |
| Sharp | Bildmetadaten, Thumbnails und Bildvorverarbeitung |
| Node.js Crypto | SHA-256 |
| Ollama API | Multimodales Captioning und Tagging |

Die Technologien sind Vorschläge, keine verbindlichen Abhängigkeiten. Bestehende Komponenten des Asset Managers sollen nach Möglichkeit wiederverwendet werden. Ein weiterer Datenbankserver nur für den Crawler ist nicht vorgesehen.

## 9. Ressourcenverbrauch und Entwicklungsbetrieb

Während der Entwicklung sollen die benötigten Server-Komponenten in der lokalen Docker-Umgebung betrieben werden. Der Import-Worker kann als optionaler Dienst im bestehenden Docker-Compose-Setup laufen; PostgreSQL und Redis sollen nach Möglichkeit gemeinsam mit dem Asset Manager genutzt werden.

- HTTP-Streaming statt vollständigem Laden großer Dateien in den Arbeitsspeicher.
- Playwright nur bei tatsächlichem Bedarf starten; statische Quellen bevorzugen.
- Begrenzte Anzahl gleichzeitiger Downloads und Thumbnail-Jobs.
- Captioning-Parallelität unabhängig konfigurieren, insbesondere bei lokaler GPU-Nutzung.
- Keine ungefragten Hintergrundimporte; Jobs werden bewusst gestartet oder geplant.
- Netzwerk-, Speicher- und Dateigrößenlimits konfigurierbar machen.
- Bei frei eingebbaren URLs Schutz vor Zugriffen auf interne Dienste (SSRF), unerwarteten Redirects und unsicheren Dateipfaden berücksichtigen. Zugangsdaten nicht in Job-Payloads oder Logs speichern.

Für einen rein lokalen Import ist kein Browser-Worker nötig. Auch der Ollama-Schritt ist optional.

## 10. Referenzbeispiel und Grenzen

Ausgangspunkt der Idee war eine Galerie-Plattform (Picazor) mit Profilen und Alben. Solche Strukturen sind grundsätzlich ein Beispiel für den Bedarf an organisierter Übernahme von Referenzen.

## 11. Grobe Aufwandsschätzung

Für einen Prototyp mit einer einfachen, autorisierten Galeriequelle:

| Bestandteil | Geschätzter Aufwand |
|---|---:|
| Galerie- und Albumerkennung | 1–2 Stunden |
| Download-Manager | 1–2 Stunden |
| Persistente Queue | 1–2 Stunden |
| Einfache Duplikaterkennung | ca. 1 Stunde |
| Fehlerbehandlung und Wiederaufnahme | 1–2 Stunden |
| Electron-Integration | 2–4 Stunden |
| **Summe** | **7–13 Stunden** |

Die Schätzung setzt vorhandene Infrastruktur, eine einfache Quelle und ein bereits nutzbares Asset-Datenmodell voraus. Sie umfasst keinen produktionsreifen, universellen Crawler, keine umfangreichen Sicherheitstests und keinen zusätzlichen Aufwand für schwierige Adapter, Rechteverwaltung oder ein vollständiges UI. Captioning und Perceptual Hashing können weiteren Aufwand verursachen, sofern sie nicht bereits im Projekt vorhanden sind.

## 12. Mögliche Umsetzungsreihenfolge

- [ ] Bestehende Import- und Speicherarchitektur prüfen.
- [ ] Gemeinsames Import-Datenmodell und Source-Adapter-Vertrag definieren.
- [ ] Lokalen Dateiimport als erste Quelle anbinden.
- [ ] Persistente Queue und Worker implementieren.
- [ ] SHA-256-Duplikaterkennung und Metadatenübernahme implementieren.
- [ ] Einen Adapter für eine Galeriequelle entwickeln.
- [ ] Import-Dialog und Job-Übersicht in Electron integrieren.
- [ ] Optionales Ollama-Captioning anbinden.
- [ ] Optional pHash, weitere Adapter und geplante Synchronisierung ergänzen.