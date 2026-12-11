# Detay masaüstü uygulaması

Detay Alüminyum panelini (panel.hasdetayaluminyum.com) kendi penceresinde açan Mac ve Windows uygulaması (Electron). İş verisi içermez; ekranların tamamı panelden gelir.

İndirme: https://panel.hasdetayaluminyum.com/indir

## Geliştirme

```bash
npm install
npm run start:local        # localhost:3000'deki paneli açar
npm run dist:mac:unsigned  # dist/ altında deneme .dmg
```

## Sürüm çıkarmak

`package.json` içinde `version` artır, sonra:

```bash
git tag v1.0.1 && git push origin v1.0.1
```

`.github/workflows/surum.yml` Mac ve Windows dosyalarını derleyip GitHub sürümüne yükler. Panel en geç 5 dakikada yeni sürümü gösterir; kurulu uygulamalar kendiliğinden güncellenir.

## Mac imzası (isteğe bağlı)

Apple Developer hesabı açılınca depo › Settings › Secrets and variables › Actions altına şu sırlar eklenir; sonraki sürümden itibaren Mac uygulaması imzalı ve noterli çıkar: `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
