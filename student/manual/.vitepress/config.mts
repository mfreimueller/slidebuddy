import { defineConfig } from 'vitepress';

// The manual is published inside the student app's GitHub Pages site, under <base path>/handbuch/.
// pages.yml sets MANUAL_BASE; locally (npm run dev) it is served at the root.
const base = (process.env.MANUAL_BASE ?? '/') as `/${string}/` | '/';

export default defineConfig({
  lang: 'de-AT',
  title: 'SlideBuddy Handbuch',
  description: 'Handbuch für Lehrkräfte: Foliensätze mit Übungen live präsentieren, Kurse führen, Nachlese freigeben.',
  base,
  cleanUrls: true,
  head: [['link', { rel: 'icon', href: `${base}icon.svg` }]],
  themeConfig: {
    logo: '/icon.svg',
    nav: [{ text: 'Überblick', link: '/ueberblick' }],
    sidebar: [
      {
        text: 'Erste Schritte',
        items: [
          { text: 'Überblick', link: '/ueberblick' },
          { text: 'Anmelden', link: '/anmelden' }
        ]
      },
      {
        text: 'Foliensätze',
        items: [
          { text: 'Foliensätze verwalten', link: '/foliensaetze' },
          { text: 'Der Editor', link: '/editor' },
          { text: 'Übungen', link: '/uebungen' },
          { text: 'Übungen mit KI schreiben', link: '/ki' }
        ]
      },
      {
        text: 'Im Unterricht',
        items: [
          { text: 'Kurse', link: '/kurse' },
          { text: 'Eine Stunde präsentieren', link: '/praesentieren' },
          { text: 'Spontan präsentieren und Nachlese-Codes', link: '/spontan' },
          { text: 'Ablauf für Schüler:innen', link: '/schueler' },
          { text: 'Häufige Fragen', link: '/fragen' }
        ]
      },
      {
        text: 'Für die Technik',
        items: [{ text: 'Einrichten und betreiben', link: '/einrichten' }]
      }
    ],
    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: 'Suchen', buttonAriaLabel: 'Suchen' },
          modal: {
            displayDetails: 'Details anzeigen',
            resetButtonTitle: 'Suche zurücksetzen',
            backButtonTitle: 'Suche schließen',
            noResultsText: 'Keine Ergebnisse für',
            footer: { selectText: 'auswählen', navigateText: 'navigieren', closeText: 'schließen' }
          }
        }
      }
    },
    outline: { label: 'Auf dieser Seite' },
    docFooter: { prev: 'Zurück', next: 'Weiter' },
    darkModeSwitchLabel: 'Design',
    sidebarMenuLabel: 'Menü',
    returnToTopLabel: 'Nach oben'
  }
});
