# Loopy

## Veebilehe kirjeldus

**Idee:** Projekti idee on luua veebileht, kus kasutajad saavad otsida ja pakkuda erinevaid teenuseid, näiteks eraõpet, koristamist jne. Teenusepakkuja saab luua profiili, lisada oma teenuse kirjelduse, hinna ja muu info. Teenuse otsija saab valida, mis temale on vaja ning valida sobiva pakkuja. Veebilehel on ka chat, mille kaudu saavad inimesed suhelda, nt täpsustada infot ja leppida aja ja hinna. E-lehel rakendatakse sisu filtreerimist, et filtreerida seda, mida inimesed avaldavad. Veebisait pakub ka kalendrit, mis teeb teenuste jälgimise lihtsaks.

**Eesmärk:** Meie eesmärk on lihtsustada teenuste otsimist ja pakkumist, et inimestel oleks lihtsam leida vajalikku abi või pakkuda oma oskusi teistele.

### Kellele see on mõeldud ja mis probleemi see lahendab
Loopy on mõeldud inimestele, kes vajavad erinevaid teenuseid või soovivad ise neid pakkuda. See aitab vältida teenuste otsimist mitmelt eri platvormilt ning lihtsustab klientide ja teenusepakkujate vahelist suhtlust.


## Projekti staatus

### Mis on antud projektis juba olemas?
* Registreerimisleht, mis on seotud Firebasiga
* README
* Avaleht
* Login leht
* Teenuste leht
* Isikliku profiili leht
* Teenuste lisamise võimalus
* Jalus
* Seadete leht (Settings, vajab täiustamist)
* Vestlusaken
* Tellimuse ja maksmise leht (Subscription, Stripe'i testrežiimis)
* Teenusepakkuja profiilileht (vajab täiustamist)
* Minu kuulutuste leht
* Korduma kippuvate küsimuste leht (KKK)
* Reviews


### Mis on antud projekti veel tulemas?
* Disain
* Terms of use


## Kasutatud tehnoloogiate loetelu
* JavaScript ECMAScript 6+
* CSS
* HTML
* Firebase

## Õpetus ja testandmed andmebaasiks

Projekti backend’i testimiseks loodi Firebase’i keskkonda eraldi testkasutaja ja mõned näidisandmed. Testkonto võimaldab kontrollida sisselogimist, profiili laadimist ja profiiliandmete muutmist Firestore’is. Kasutaja dokumendi alla lisati eesnimi, perekonnanimi, telefon, aadress ja avatarUrl, et oleks võimalik kontrollida nii andmete lugemist kui ka salvestamist.

Firestore’i loodi ka paar näidiseset, mille abil sai testida kataloogi kuvamist, üksikeseme lehte, uue eseme lisamist ja ostukorvi funktsionaalsust. Lisaks salvestati Firebase Storage’i mõned testpildid, et kontrollida piltide üleslaadimist ning getDownloadURL() kaudu kuvamist.

Sisse logides testkasutajaga on võimalik kiiresti veenduda, et profiili muutmine, eseme lisamine ja piltide töötlemine toimib korrektselt, mis teeb backend’i stabiilsuse kontrollimise lihtsaks ja ühtseks.

## Kuidas projekti lokaalselt käivitada?

1. Clone'i repository oma eelistatud arenduskeskkonda. Selle jaoks vajuta sinist nuppu Code siinsamas lehel ning vali tekst Clone with HTTPS lahtrist.
2. Ava PyCharm (või muu eelistatud arenduskeskkond). Kui oled avalehel (nimekiri sinu projektidest), siis vali Clone Repository/Get from VCS ja kopeeri link URL kasti.
3. Kui sul on teine projekt aktiivne, siis leiad selle sama nupu ülevalt realt, kus on aktiivse projekti nimi, ning seda avades ilmub rippmenüü valikutega.
4. Kui projekt on ära laadinud, siis vaata üle, et kõik failid oleks olemas - kui kõik kaustad ja failid tunduvad samad, mis siin GitLabis, siis on hästi.
5. Ava fail "index.html" ja paremklõpsa sellel.
6. Vajutage "Open in" ja siis vali "Browser" ja "Default".

## Autorite nimed
* Lev Podretšnev
* Alisa Dmitrieva
* Arina Saar