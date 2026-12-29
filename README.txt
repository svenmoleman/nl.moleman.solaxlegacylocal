SolaX Local - Homey Energy
==========================

Deze Homey SDK 3-app leest een SolaX WiFi-dongle rechtstreeks op het lokale
netwerk uit. Er is geen cloudaccount of externe dienst nodig. De app vraagt:

GET http://<dongle-ip>/api/realTimeData.htm

Installatie en koppelen
-----------------------
Installeer/deploy de app volgens de gebruikelijke Homey SDK 3-workflow. Kies in
Homey voor apparaat toevoegen en selecteer SolaX Local. Voer het lokale IPv4-
adres van de dongle in; de app test de verbinding voordat het apparaat wordt
toegevoegd. URL's, poorten, DNS-namen en niet-lokale IPv4-adressen worden niet
geaccepteerd.

Na het koppelen is het IP-adres wijzigbaar via de apparaatinstellingen. Het
uitleesinterval is instelbaar in de app-instellingen (1–3600 hele seconden) en
wordt na opslaan direct op alle SolaX-apparaten toegepast. Zolang er geen
centraal interval is opgeslagen, gebruikt elk apparaat zijn eigen interval uit
de apparaatinstellingen. Het standaardinterval is 30 seconden.

Meetwaarden en beschikbaarheid
------------------------------
`Data[6]` wordt als `measure_power` in watt gepubliceerd wanneer de waarde
geldig, eindig en niet-negatief is. Nul is geldig. De voorlopige match is
gebaseerd op één eerder waargenomen meting: `Data[6]` en de Home Assistant-
entiteit `sensor.zolder_solax_c9752c35_power_now` stonden beide op 41 W. Deze
match is tijdens deze implementatie niet opnieuw op de installatie bevestigd.
Lege posities in de `Data`-array van oudere donglefirmware worden als ontbrekende
waarden gelezen; de positie van latere meetwaarden blijft behouden.

`Data[8]` wordt niet als afzonderlijke dagopbrengst-capability gepubliceerd.
Homey Energy gebruikt de actuele `measure_power`-waarde en de cumulatieve
`meter_power`-waarde; de eigen `measure_energy_today`-capability is daarom
verwijderd. Bij initialisatie wordt deze oude capability ook van bestaande
apparaten verwijderd. Bestaande Flows die ervan afhankelijk zijn, moeten worden
aangepast en kunnen na de update niet meer werken.

De tiende entry, `Data[9]`, wordt volgens de aangeleverde mapping gebruikt als
de levenslange cumulatieve productie in kWh en is de bron voor `meter_power`.
Homey's Energy-richtlijn gebruikt `measure_power` voor huidig vermogen en
`meter_power` voor cumulatieve energie; deze driver heeft de klasse
`solarpanel`. De mapping van `Data[9]` is tijdens deze implementatie niet met
de dongle of Home Assistant bevestigd. `Data[9]` wordt alleen bijgewerkt
wanneer de waarde geldig, eindig en niet-negatief is; nul is geldig.

Homey Energy verwacht dat cumulatieve `meter_power` alleen toeneemt. Daarom
wordt de ruwe `Data[9]`-waarde rechtstreeks gevolgd zolang zij toeneemt. Als
een geldige waarde lager wordt (bijvoorbeeld na een reset van de omvormer),
bewaart de app de laatst gepubliceerde Homey-stand met een persistente offset
en telt zij latere toenames van de geresette omvormerteller daarbij op. Een
diagnostische waarschuwing wordt gelogd. Een tijdelijke afwijking die op een
reset lijkt, is niet te onderscheiden van een echte reset en krijgt dezelfde
behandeling.

De offsetstatus wordt vóór publicatie opgeslagen om dubbele verwerking na een
herstart te voorkomen. Bij de eerste geldige uitlezing wordt een bestaande
hogere `meter_power`-stand behouden; de oude, lokaal opgebouwde dagtellerstatus
wordt niet gelezen of gewijzigd. Een hogere ruwe `Data[9]` kan de bestaande
Homey-stand eenmalig verhogen. De app kan eerdere Energy-historie niet
herberekenen of garanderen hoe Homey een migratiesprong in historische
rapporten verwerkt.

Bij een mislukte of ongeldige uitlezing wordt het apparaat onbeschikbaar
gemarkeerd. De laatst bekende waarde blijft behouden maar wordt niet opnieuw
als meting gepubliceerd; na een succesvolle uitlezing herstelt de
beschikbaarheid automatisch.

Er worden geen andere indices als sensormetingen gepubliceerd totdat index,
eenheid en schaal zijn gecontroleerd.

Model en firmware
-----------------
De voorlopige referentiecombinatie is een SolaX X1 met dongletype `AL_SI` en
firmware `Solax_SI_CH_2nd_20160912_DE02`. Andere modellen en firmwareversies
kunnen een andere indeling van de `Data`-array hebben; neem deze mapping niet
zonder metingen over.

Identiteit en privacy
--------------------
Als de dongle een serienummer verstrekt, wordt alleen een SHA-256-hash daarvan
als Homey-identiteit gebruikt; volledige serienummers en ruwe antwoorden
worden niet gelogd. Als geen serienummer beschikbaar is, gebruikt Homey het
IP-adres tijdens de eerste koppeling als fallback-identiteit. Het IP-adres kan
daarna worden gewijzigd in de apparaatinstellingen, maar opnieuw koppelen op
een ander adres kan als een nieuw apparaat worden gezien.

Verificatiestatus
-----------------
Er was tijdens deze implementatie geen toegang tot de dongle, Home Assistant
of de Homey Energy-weergave. De vergelijking van `Data[6]` en de
betekenis/eenheid van `Data[9]` blijven openstaande installatiecontroles.
`Data[8]` wordt niet gebruikt of gepubliceerd. Ook moet op de echte installatie worden gecontroleerd
hoe Homey Energy de teller na een omvormerreset en bij een bestaande meterstand
weergeeft. Netwerkuitval gevolgd door herstel moet eveneens op hardware worden
gecontroleerd. Geautomatiseerde tests, TypeScript-build en lint controleren de
client, resetcompensatie en polling-lifecycle.
