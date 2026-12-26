# Country broker and crypto exchange research

This file tracks the country-by-country sweep. The connector rule is strict: an official, documented, self-serve API that a retail customer can use with their own key or OAuth, read access is enough, no scraping, no partner or approval deal, no order placement and no paid plan.

The source file for this plan was not present in the repository when the day 5 run started. This table starts at British Indian Ocean Territory, the first todo row named for day 5, and continues in alphabetical country order. Rows through Ethiopia were checked in the day 5 pass; the rows after Ethiopia (Falkland Islands through Madagascar) were checked in the day 6 pass; the rows after Madagascar (Malawi through Saint Lucia) were checked in the day 7 pass; the rows from Saint Vincent and the Grenadines through Zimbabwe were checked in the day 8 pass; the A–B block before British Indian Ocean Territory (Afghanistan through British Virgin Islands) was checked in the day 9 pass; the remaining territories and special regions block was checked in the day 10 pass.

| Country | Candidates checked | Pass | Fail | Connector built | Reason on fail |
| --- | --- | --- | --- | --- | --- |
| Afghanistan | Afghanistan Stock Exchange brokers, local banks, local crypto services | 0 | 1 | No | No local broker or exchange publishes a self-serve retail API |
| Albania | Albanian Securities Exchange brokers, local banks | 0 | 1 | No | No local broker or bank publishes a self-serve retail API |
| Algeria | Algerie Bourse brokers, local banks | 0 | 1 | No | No local broker or bank publishes a self-serve retail API |
| American Samoa | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Andorra | Andbank, MoraBanc, local brokers | 0 | 1 | No | Banks and brokers publish no self-serve retail API |
| Angola | BODIVA brokers, local banks, local crypto services | 0 | 1 | No | No local broker or exchange publishes a self-serve retail API |
| Anguilla | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Antarctica | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Antigua and Barbuda | Local banks, regional brokers | 0 | 1 | No | No retail broker or exchange API found |
| Argentina | Ripio, Buenbit, Lemon, Cocos Capital, Balanz | 1 | 0 | Yes (`RIPIO`) | Ripio passes with official self-serve read-only API credentials (recorded in the day 9 global list); other local brokers publish no self-serve retail API |
| Armenia | Armenia Securities Exchange brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Aruba | Local banks, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Azerbaijan | Baku Stock Exchange brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Bahamas | BISX brokers, local banks, local crypto firms | 0 | 1 | No | No official self-serve retail API found |
| Bahrain | Bahrain Bourse brokers, Rain, CoinMENA | 0 | 1 | No | Rain publishes staging docs only; CoinMENA publishes no retail API; banks and brokers publish no retail API |
| Bangladesh | Dhaka Stock Exchange brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Barbados | Barbados Stock Exchange brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Belarus | BCSE brokers, local banks, local crypto services | 0 | 1 | No | No official self-serve retail API verified |
| Belize | Local banks, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Benin | BRVM member brokers, local banks | 0 | 1 | No | Regional brokers publish no self-serve retail API |
| Bermuda | BSX brokers, local banks, local crypto firms | 0 | 1 | No | No official self-serve retail API found |
| Bhutan | Royal Securities Exchange brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Bolivia | Bolsa Boliviana de Valores brokers, local banks, local crypto exchanges | 0 | 1 | No | No official self-serve retail API found |
| Bonaire | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Bosnia and Herzegovina | SASE and BLSE brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Botswana | Botswana Stock Exchange brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Bouvet Island | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| British Virgin Islands | Local banks, offshore brokers | 0 | 1 | No | Offshore brands publish no verified self-serve read-only API |
| British Indian Ocean Territory | No local retail broker or exchange; international accounts only | 0 | 1 | No | No local retail broker or crypto exchange with an official self-serve API found |
| Brunei | BIBD, Baiduri Bank, local unit trusts | 0 | 1 | No | Banks and unit trusts publish no self-serve retail portfolio API |
| Bulgaria | BenchMark, Karoll, ELANA, Bulgarian crypto exchanges | 0 | 1 | No | No official self-serve retail API found for brokers or local exchanges |
| Burkina Faso | BRVM member brokers, UMOA-Titres services | 0 | 1 | No | Regional brokers publish no self-serve retail API |
| Burundi | Local banks and microfinance brokers | 0 | 1 | No | No retail broker or exchange with a public API found |
| Cambodia | Phillip Bank, local securities firms, crypto exchanges | 0 | 1 | No | No documented self-serve retail API found |
| Cameroon | Local brokers and mobile money crypto services | 0 | 1 | No | No documented self-serve retail API found |
| Cape Verde | Local banks and funds | 0 | 1 | No | No retail broker API found |
| Cayman Islands | Butterfield, CIBC FirstCaribbean, fund platforms | 0 | 1 | No | Banks and fund platforms publish no self-serve retail API |
| Central African Republic | Local banks and crypto platforms | 0 | 1 | No | No documented self-serve retail API found |
| Chad | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Chile | Renta4, Consorcio, BTG Pactual Chile, Buda, Orionx | 0 | 1 | No | No official self-serve retail API found for brokers or local exchanges in this pass |
| China | Futu, Tiger, Eastmoney, mainland brokers | 0 | 1 | No | Futu needs partner/approval access; mainland brokers publish no retail API; crypto exchanges are restricted |
| Colombia | Renta4, Davivienda, Wenia, Bitso | 0 | 1 | No | Local brokers publish no self-serve retail API; Bitso is covered by the Mexico connector |
| Comoros | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Congo (Republic) | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Cook Islands | Local banks and trusts | 0 | 1 | No | No retail broker or exchange API found |
| Costa Rica | Acobo, BAC, local crypto exchanges | 0 | 1 | No | No documented self-serve retail API found |
| Croatia | Intercapital, Agram Brokeri | 0 | 1 | No | No official self-serve retail API found |
| Cuba | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Curacao | Local banks and fund platforms | 0 | 1 | No | No retail broker or exchange API found |
| Cyprus | Freedom24, eToro, Saxo Bank, local crypto exchanges | 0 | 1 | No | Freedom24 and eToro are already built; Saxo needs approval; no new local self-serve API found |
| Czechia | Fio banka, Portu, XTB, DEGIRO | 0 | 1 | No | Fio banka is already built; Portu and XTB publish no self-serve API; DEGIRO offers no API |
| Denmark | Nordnet, Saxo Bank, Danske Bank | 0 | 1 | No | Nordnet is not onboarding new API customers; Saxo needs approval; banks publish no retail API |
| Djibouti | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Dominica | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Dominican Republic | Alpha Inversiones, Banco Popular, local crypto exchanges | 0 | 1 | No | No documented self-serve retail API found |
| Ecuador | Renta4, Banco Pichincha, local crypto platforms | 0 | 1 | No | No documented self-serve retail API found |
| Egypt | EFG Hermes, Thndr, local crypto exchanges | 0 | 1 | No | EFG Hermes and Thndr publish no self-serve retail API; no local exchange API found |
| El Salvador | Local banks, Chivo wallet, Bitfinex | 0 | 1 | No | Chivo publishes no API; local banks publish no retail API; Bitfinex is already built |
| Equatorial Guinea | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Eritrea | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Estonia | LHV, Swedbank, Bitstamp | 0 | 1 | No | Banks publish no retail API; Bitstamp is already built; no new provider found |
| Eswatini | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Ethiopia | Local banks and securities firms | 0 | 1 | No | No documented self-serve retail API found |
| Falkland Islands | No local retail broker or exchange; international accounts only | 0 | 1 | No | No local retail broker or crypto exchange with an official self-serve API found |
| Faroe Islands | Local banks and fund platforms | 0 | 1 | No | Banks and fund platforms publish no self-serve retail API |
| Fiji | Kontiki Capital, BSP Financial Group, Westpac Fiji | 0 | 1 | No | Kontiki API is public market data with a partner form; no qualifying retail account API found |
| Finland | OP Financial Group, Nordea Finland, Mandatum | 0 | 1 | No | No official self-serve retail API verified |
| France | Paymium, Boursorama Banque, Credit Agricole | 0 | 1 | No | Paymium account API needs an approved verified account; banks publish no self-serve retail API |
| Gabon | BGFI Bank Gabon, Airtel Money Gabon | 0 | 1 | No | No qualifying retail read-only API found |
| Gambia | Trust Bank, GTBank Gambia, KoinKoin | 0 | 1 | No | No API verified for the local candidates; KoinKoin access for Gambian users not verified |
| Georgia | TBC Bank, Bank of Georgia, Liberty Bank | 0 | 1 | No | TBC API is exchange rates only; Bank of Georgia API is business online only |
| Germany | Commerzbank, DKB, Consorsbank | 0 | 1 | No | No qualifying self-serve retail API verified |
| Ghana | KoinKoin, GCB Bank, Absa Bank Ghana | 0 | 1 | No | KoinKoin documents self-serve keys and balance reads (recorded in the day 6 global list); banks publish no retail API |
| Greece | Eurobank, Alpha Bank, National Bank of Greece | 0 | 1 | No | No qualifying retail self-serve API verified |
| Greenland | GronlandsBANKEN, Bankivik | 0 | 1 | No | No qualifying retail API found |
| Guatemala | Banco Industrial, BAC Guatemala, Banrural | 0 | 1 | No | No qualifying retail read-only API found |
| Guinea | VistaGui, Ecobank Guinea, Societe Generale Guinee | 0 | 1 | No | No qualifying retail API found |
| Guyana | Republic Bank Guyana, Demerara Bank, GBTI | 0 | 1 | No | No qualifying retail API found |
| Haiti | Sogebank, Unibank, Capital Bank Haiti | 0 | 1 | No | No qualifying retail API found |
| Honduras | Ficohsa, Banco Atlantida, BAC Honduras | 0 | 1 | No | No qualifying retail API found |
| Hong Kong | OSL, ZA Bank, HSBC Hong Kong | 0 | 1 | No | OSL documents read-only API access but retail availability without approval not verified; banks publish no retail API |
| Hungary | OTP Bank, Erste Bank Hungary, K&H Bank | 0 | 1 | No | No qualifying retail self-serve API verified |
| Iceland | Islandsbanki, Arion Bank, Landsbankinn | 0 | 1 | No | No qualifying retail API found |
| India | ICICI Bank, HDFC Bank, Kotak Mahindra Bank | 0 | 1 | No | Banks publish no self-serve retail portfolio API; India broker names were covered earlier |
| Indonesia | OSL, BCA, Bank Mandiri | 0 | 1 | No | OSL retail access without approval not verified; Indonesian exchanges failed earlier |
| Iran | Bank Melli Iran, Bank Mellat, Bank Saderat Iran | 0 | 1 | No | No qualifying retail API found |
| Iraq | Trade Bank of Iraq, Rafidain Bank, National Bank of Iraq | 0 | 1 | No | No qualifying retail API found |
| Ireland | Davy, Goodbody, Interactive Brokers Ireland | 0 | 1 | No | Interactive Brokers is already built; no new local self-serve API verified |
| Israel | IBI Trade, Meitav Trade, Excellence Trade | 0 | 1 | No | No official self-serve retail API found |
| Italy | Fineco, Banca Sella, Banca Mediolanum | 0 | 1 | No | No official self-serve retail API found |
| Ivory Coast | BRVM, NSIA Banque Cote d'Ivoire, Societe Generale Cote d'Ivoire | 0 | 1 | No | No official self-serve retail API found |
| Jamaica | JMMB, NCB Capital Markets, Barita Investments | 0 | 1 | No | No official self-serve retail API found |
| Japan | Monex, SBI Securities, Rakuten Securities | 0 | 1 | No | No new API confirmed; bitbank, GMO Coin and bitFlyer are already built |
| Jordan | Jordan Ahli Bank, Cairo Amman Bank, Capital Bank of Jordan | 0 | 1 | No | No official self-serve retail API found |
| Kazakhstan | Halyk Finance, Freedom Broker Kazakhstan, Bybit Kazakhstan | 0 | 1 | No | Bybit is already built; no new local self-serve API verified |
| Kenya | NCBA Investment Bank, Dyer & Blair, KCB Bank Kenya | 0 | 1 | No | No official self-serve retail API found |
| Kuwait | NBK, Kuwait Finance House, Boubyan Bank | 0 | 1 | No | No official self-serve retail API found |
| Kyrgyzstan | FINCA Bank Kyrgyzstan, Optima Bank, DemirBank | 0 | 1 | No | FINCA open API covers public information only, not customer accounts |
| Laos | BCEL, Lao Development Bank, JDB Bank | 0 | 1 | No | No official self-serve retail API found |
| Latvia | BluOr Bank, Citadele, Swedbank Latvia | 0 | 1 | No | BluOr API needs registration and application; not verified as self-serve |
| Lebanon | Bank Audi, BLOM Bank, Byblos Bank | 0 | 1 | No | No official self-serve retail API found |
| Lesotho | Standard Lesotho Bank, Nedbank Lesotho, Lesotho PostBank | 0 | 1 | No | No official self-serve retail API found |
| Liberia | Ecobank Liberia, LBDI, International Bank Liberia | 0 | 1 | No | No official self-serve retail API found |
| Libya | Jumhouria Bank, Wahda Bank, National Commercial Bank Libya | 0 | 1 | No | No official self-serve retail API found |
| Liechtenstein | Bank Frick, LGT, VP Bank, LCX | 0 | 1 | No | VP Bank API is PSD2 for third parties; LCX self-serve read-only access not confirmed |
| Lithuania | LKU Group, Siauliu Bankas, Swedbank Lithuania | 0 | 1 | No | LKU API is PSD2 for third parties, not self-serve retail |
| Luxembourg | LCX, Banque de Luxembourg, BGL BNP Paribas | 0 | 1 | No | LCX key creation exists but self-serve read-only access not confirmed; banks publish no retail API |
| Macau | BOC Macau, Banco Nacional Ultramarino, ICBC Macau | 0 | 1 | No | No official self-serve retail API found |
| Madagascar | BNI Madagascar, BOA Madagascar, Societe Generale Madagasikara | 0 | 1 | No | No official self-serve retail API found |
| Malawi | FDH Bank, National Bank of Malawi, local forex bureaux | 0 | 1 | No | No official self-serve retail API found |
| Malaysia | Luno Malaysia, Tokenize, Rakuten Trade, Maybank | 0 | 1 | No | Luno is already built; Tokenize and banks publish no self-serve retail API |
| Maldives | Bank of Maldives, Maldives Islamic Bank | 0 | 1 | No | No official self-serve retail API found |
| Mali | BRVM member brokers, local banks | 0 | 1 | No | Regional brokers publish no self-serve retail API |
| Malta | MeDirect, Calamatta Cuschieri, local crypto exchanges | 0 | 1 | No | No official self-serve retail API verified |
| Marshall Islands | Local banks and trusts | 0 | 1 | No | No retail broker or exchange API found |
| Mauritania | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Mauritius | MCB, SBM, local fund platforms | 0 | 1 | No | Banks and fund platforms publish no self-serve retail API |
| Mexico | Bitso, Actinver, GBM, Kuspit | 0 | 1 | No | Bitso is already built; local brokers publish no self-serve retail API |
| Micronesia | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Moldova | MAIB, Moldindconbank, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Monaco | CFM Indosuez, local private banks | 0 | 1 | No | Private banks publish no self-serve retail API |
| Mongolia | Khan Bank, Golomt Bank, local securities firms | 0 | 1 | No | No official self-serve retail API found |
| Montenegro | Crnogorska Komercijalna Banka, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Morocco | BMCE, Attijariwafa Bank, Valoris Securities | 0 | 1 | No | No official self-serve retail API found |
| Mozambique | BCI, Millennium bim, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Myanmar | KBZ Bank, AYA Bank, local securities firms | 0 | 1 | No | No official self-serve retail API found |
| Namibia | Standard Bank Namibia, FNB Namibia, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Nauru | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Nepal | Nabil Bank, NEPSE brokers, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Netherlands | Bitvavo, DEGIRO, bunq, ABN AMRO | 0 | 1 | No | Bitvavo is already built; DEGIRO offers no API; banks publish no retail API |
| New Zealand | Sharesies, Hatch, Easy Crypto | 0 | 1 | No | No official self-serve retail API verified |
| Nicaragua | BAC Nicaragua, Banco Lafise, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Niger | BRVM member brokers, local banks | 0 | 1 | No | Regional brokers publish no self-serve retail API |
| Nigeria | KoinKoin, Quidax, Busha, NGX brokers | 0 | 1 | No | KoinKoin read-only permission and Quidax retail access were not confirmed; Busha needs a business account |
| North Korea | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| North Macedonia | Komercijalna Banka, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Norway | Nordnet, DNB, local brokers | 0 | 1 | No | Nordnet is not onboarding new API customers; banks publish no retail API |
| Oman | Bank Muscat, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Pakistan | JS Global, AKD Securities, local banks | 0 | 1 | No | No official self-serve retail API found |
| Palau | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Palestine | Bank of Palestine, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Panama | Banco General, local brokers, crypto exchanges | 0 | 1 | No | No official self-serve retail API found |
| Papua New Guinea | BSP Financial Group, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Paraguay | Sudameris Bank, local brokers, crypto exchanges | 0 | 1 | No | No official self-serve retail API found |
| Peru | BTG Pactual Peru, Credicorp, Buda | 0 | 1 | No | No official self-serve retail API found |
| Philippines | Coins.ph, PDAX, COL Financial | 0 | 1 | No | Coins.ph self-serve access was not confirmed earlier; PDAX and COL publish no self-serve retail API |
| Poland | XTB, mBank, zondacrypto | 0 | 1 | No | No official self-serve retail API verified |
| Portugal | Banco Invest, Millennium bcp, local crypto exchanges | 0 | 1 | No | Banco Invest live PSD2 needs an eIDAS certificate and TPP status; banks publish no retail API |
| Puerto Rico | Popular, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Qatar | QNB, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Romania | BVB brokers, TradeVille, local banks | 0 | 1 | No | TradeVille needs a signed contract addendum; no other self-serve retail API found |
| Russia | Tinkoff, Finam, local crypto exchanges | 0 | 1 | No | No official self-serve retail API verified for retail customers |
| Rwanda | Bank of Kigali, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Saint Kitts and Nevis | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Saint Lucia | Local banks | 0 | 1 | No | No retail broker or exchange API found |

| Saint Vincent and the Grenadines | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Samoa | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| San Marino | Local banks, Italian brokers | 0 | 1 | No | No official self-serve retail API found |
| Sao Tome and Principe | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Saudi Arabia | SNB, Al Rajhi, local brokers, Rain | 0 | 1 | No | Local banks and brokers publish no self-serve retail API; Rain needs a business account |
| Senegal | BRVM member brokers, local banks | 0 | 1 | No | Regional brokers publish no self-serve retail API |
| Serbia | Local brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Seychelles | Local brokers, crypto exchanges | 0 | 1 | No | No official self-serve retail API found |
| Sierra Leone | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Sint Maarten | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Slovakia | Local brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Slovenia | Local brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Solomon Islands | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Somalia | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| South Sudan | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Sri Lanka | CSE brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Sudan | Local banks, Khartoum brokers | 0 | 1 | No | No official self-serve retail API found |
| Suriname | Local banks, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Syria | Local banks, Damascus brokers | 0 | 1 | No | No official self-serve retail API found |
| Tajikistan | Local banks, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Tanzania | DSE brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Timor-Leste | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Togo | BRVM member brokers, local banks | 0 | 1 | No | Regional brokers publish no self-serve retail API |
| Tonga | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Trinidad and Tobago | Local brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Tunisia | BVMT brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Turkmenistan | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Turks and Caicos Islands | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Tuvalu | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Uganda | USE brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Ukraine | Local brokers, local banks, crypto exchanges | 0 | 1 | No | Local banks and brokers publish no self-serve retail API; no other self-serve exchange API verified |
| United Arab Emirates | Local brokers, local banks, BitOasis, Rain | 0 | 1 | No | Local banks and brokers publish no self-serve retail API; Rain needs a business account and BitOasis publishes no self-serve API |
| Uruguay | Local brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Uzbekistan | Local banks, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Vanuatu | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Vatican City | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Venezuela | Local brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Vietnam | SSI, VNDIRECT, TCBS, local crypto exchanges | 0 | 1 | No | Local brokers publish no self-serve retail API; no self-serve exchange API verified |
| British Virgin Islands | Local banks, offshore brokers | 0 | 1 | No | No official self-serve retail API found |
| U.S. Virgin Islands | Local banks, US brokers | 0 | 1 | No | No local broker or exchange API; US brokers are already covered in the US list |
| Yemen | Local banks, local brokers | 0 | 1 | No | No official self-serve retail API found |
| Zambia | LuSE brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Zimbabwe | ZSE brokers, local banks | 0 | 1 | No | No official self-serve retail API found |

| Kosovo | Local brokers, local banks | 0 | 1 | No | No official self-serve retail API found |
| Aland Islands | Local banks and fund platforms | 0 | 1 | No | No official self-serve retail API found |
| Ashmore and Cartier Islands | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Baker Island | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Christmas Island | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Clipperton Island | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Cocos (Keeling) Islands | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Coral Sea Islands | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| French Guiana | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| French Polynesia | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Gibraltar | Local brokers, local crypto firms | 0 | 1 | No | Offshore brands publish no verified self-serve read-only API |
| Guadeloupe | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Guernsey | Local banks, offshore brokers | 0 | 1 | No | Offshore brands publish no verified self-serve read-only API |
| Heard Island and McDonald Islands | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Howland Island | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Isle of Man | Local banks, offshore brokers | 0 | 1 | No | Offshore brands publish no verified self-serve read-only API |
| Jarvis Island | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Jersey | Local banks, offshore brokers | 0 | 1 | No | Offshore brands publish no verified self-serve read-only API |
| Johnston Atoll | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Kingman Reef | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Martinique | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Mayotte | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Midway Islands | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| New Caledonia | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Niue | Local banks | 0 | 1 | No | No retail broker or exchange API found |
| Norfolk Island | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Northern Mariana Islands | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |
| Palmyra Atoll | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Pitcairn Islands | No retail brokers or exchanges | 0 | 1 | No | No qualifying retail API found |
| Reunion | Local banks, regional brokers | 0 | 1 | No | No official self-serve retail API found |

## Countries already checked on earlier days

United States, Canada, United Kingdom and Europe (including Germany, France, Italy, Spain, Portugal, Ireland, Netherlands, Switzerland, Nordics), India, Japan, South Korea, Taiwan, Hong Kong, Singapore, Australia, New Zealand and Brazil were covered on days 1 to 4 in `docs/BROKER-CHECK-SHEET.md`.