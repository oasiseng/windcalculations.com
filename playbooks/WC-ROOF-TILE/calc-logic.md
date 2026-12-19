# WC-ROOF-TILE Calculation Logic

## Governing SOP
- `SOP - Roofing HVHZ`
- `Roofing_Wind_Letter_SOP`

## Engineering Dependencies
- ASCE 7-22 Chapter 30 C&C
- HVHZ wind speed by county and risk category (FBC-B 1620.2): Miami-Dade 165 / 175 / 186 / 195 mph and
  Broward 156 / 170 / 180 / 185 mph for Risk Category I / II / III / IV. 175 mph is Miami-Dade Risk Category II only.
- Exposure C unless Exposure D applies (FBC-B 1620.3). Exposure B is not used in the HVHZ.
- RAS 127 Moment Method or Uplift Method
- RAS 127 Tables 1-12 cover 175 mph, Risk Category II only (gable or hip roof, Exposure C or D, roof slope,
  mean roof height to 60 ft). Any other case needs signed and sealed ASD pressures per ASCE 7.
- λ, Mg, Mf values from NOA
- Zone 1 / 2 / 3 pressures (ASD)

## Relationship Map
ASCE wind calc or RAS 127 table -> Zone 1/2/3 ASD pressures (Pasd) -> RAS 127 Mr = (Pasd x λ) - Mg -> compare to NOA Mf ->
If Mf >= Mr in every zone -> populate HVHZ form sections D/E -> issue signed letter.

## Not a substitute
The public Rigid Tile Uplift Calculator (FBC-B 1609.6.3, Equation 16-18) is not the RAS 127 check.
Section 1609 is outside the HVHZ scope of Chapter 16 (FBC-B 1601.1 exception), so its output is not used for HVHZ tile attachment.
