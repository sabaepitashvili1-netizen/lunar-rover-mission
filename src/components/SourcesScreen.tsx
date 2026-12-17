import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useMemo } from 'react';
import {
  formatDistanceValue,
  formatElevationValue,
  getDistanceUnitLabel,
  getElevationUnitLabel,
  type UnitSystem,
} from '../lib/settings.ts';
import { computeTerrainStats, type TerrainData } from '../lib/terrain.ts';

interface SourcesScreenProps {
  terrain: TerrainData | null;
  units?: UnitSystem;
  onBackToMission: () => void;
}

export function SourcesScreen({
  terrain,
  units = 'metric',
  onBackToMission,
}: SourcesScreenProps) {
  const stats = useMemo(
    () => (terrain ? computeTerrainStats(terrain) : null),
    [terrain]
  );

  const distUnit = getDistanceUnitLabel(units);
  const elevUnit = getElevationUnitLabel(units);

  return (
    <section className="max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-[#8C8A86]/25">
        <div>
          <p className="text-xs text-[#8C8A86] mb-1.5">
            მეთოდოლოგია და მონაცემთა პასპორტი
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#E8EEF5]">
            წყაროები და შეზღუდვები
          </h1>
        </div>

        <button
          type="button"
          onClick={onBackToMission}
          className="inline-flex items-center gap-2 px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>მისიაზე გადასვლა</span>
        </button>
      </div>

      {/* Primary Scientific Data Sources with Official Product Names & URLs */}
      <div className="border border-[#8C8A86]/25 bg-[#05070D] p-6 space-y-4">
        <h2 className="text-base font-semibold text-[#E8EEF5]">
          ოფიციალური სამეცნიერო წყაროები და პროდუქტები
        </h2>

        <div className="space-y-4 text-sm text-[#E8EEF5]/90 leading-relaxed">
          <div className="border-l-2 border-[#5FD0C5] pl-4 space-y-1">
            <h3 className="font-medium text-[#E8EEF5]">
              NASA LRO LOLA — Site01 5 მ/პიქსელი სამხრეთ პოლუსის DEM (Barker et al. 2021)
            </h3>
            <p className="text-xs text-[#8C8A86]">
              ფაილები: <span className="font-mono text-[#E8EEF5]">site_heights.png</span> (
              <span className="font-mono">2048×2048</span>, <span className="font-mono">მ = ((R·256 + G) - 32768) / 2</span>) და{' '}
              <span className="font-mono text-[#E8EEF5]">site_slope.png</span> (<span className="font-mono">გრადუსი = value / 4</span>).
              5 მ რუკა; პიქსელების ~90% ინტერპოლირებულია (მედიანური დახრილობის RMS ცდომილება ~1.5–2.5°).
            </p>
            <div className="pt-1 text-xs">
              <a
                href="https://pgda.gsfc.nasa.gov/data/LOLA_5mpp/Site01/Site01_final_adj_5mpp_surf.tif"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#5FD0C5] hover:underline"
              >
                <span>PGDA LOLA 5mpp Site01_final_adj_5mpp_surf.tif</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="border-l-2 border-[#5FD0C5] pl-4 space-y-1">
            <h3 className="font-medium text-[#E8EEF5]">
              NASA LRO LOLA — გლობალური ლაზერული ალტიმეტრია (LDEM_16 / LDEM_4)
            </h3>
            <p className="text-xs text-[#8C8A86]">
              პროდუქტი: <span className="font-mono text-[#E8EEF5]">LRO_LOLA_GDR_LDEM_16</span> ·
              16-ბიტიანი RGB სიმაღლის რუკა (<span className="font-mono text-[#E8EEF5]">moon_heights.png</span>,
              <span className="font-mono"> 2880×1440</span>, <span className="font-mono">მ = (R·256 + G) - 32768</span>, 1 მ სიზუსტე).
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1 text-xs">
              <a
                href="https://imbrium.mit.edu/DATA/LOLA_GDR/CYLINDRICAL/IMG/LDEM_16.IMG"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#5FD0C5] hover:underline"
              >
                <span>MIT LOLA GDR Archive (LDEM_16.IMG)</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
              <a
                href="https://pds-geosciences.wustl.edu/missions/lro/lola.htm"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#5FD0C5] hover:underline"
              >
                <span>NASA PDS Geosciences Node — LRO LOLA</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="border-l-2 border-[#F2A541] pl-4 space-y-1">
            <h3 className="font-medium text-[#E8EEF5]">
              NASA SVS CGI Moon Kit (ID #4720 — Ernie Wright / GSFC)
            </h3>
            <p className="text-xs text-[#8C8A86]">
              პროდუქტი: <span className="font-mono text-[#E8EEF5]">CGI Moon Kit Color &amp; Displacement</span> ·
              გამოიყენება 3D მთვარის ფერადი ზედაპირისა (<span className="font-mono text-[#E8EEF5]">moon_color.jpg</span>) და
              ვიზუალური რელიეფისთვის, Lunar Reconnaissance Orbiter (LRO) კამერისა (LROC) და LOLA-ს მონაცემებზე დაყრდნობით.
            </p>
            <div className="pt-1 text-xs">
              <a
                href="https://svs.gsfc.nasa.gov/4720/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#F2A541] hover:underline"
              >
                <span>https://svs.gsfc.nasa.gov/4720/</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="border-l-2 border-[#F2A541] pl-4 space-y-1">
            <h3 className="font-medium text-[#E8EEF5]">
              NASA SVS Deep Star Maps 2020 &amp; astronomy-engine (ასტრონომიული ცა)
            </h3>
            <p className="text-xs text-[#8C8A86]">
              პროდუქტი: <span className="font-mono text-[#E8EEF5]">starmap_2020_4k.exr</span>{' '}
              (<span className="font-mono text-[#E8EEF5]">starmap.jpg</span>, J2000 ეკვატორული კოორდინატები, ცენტრი RA 0h, Hipparcos/Tycho-2 ვარსკვლავები) და{' '}
              <span className="font-mono text-[#E8EEF5]">astronomy-engine</span> მზის (~0.53°), დედამიწის (~1.9° ფაზითა და მიმართულებით) და მერკური–სატურნის ეფემერიდებისთვის. მთვარესთან მიბმული სისტემა ითვლება{' '}
              <span className="font-mono text-[#E8EEF5]">Libration(date)</span> (elat, elon) და{' '}
              <span className="font-mono text-[#E8EEF5]">RotationAxis(Moon)</span> მეშვეობით (~0.03° სიზუსტე JPL DE440 PA/ME სისტემასთან შედარებით).
            </p>
            <div className="pt-1 text-xs">
              <a
                href="https://svs.gsfc.nasa.gov/4851/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#F2A541] hover:underline"
              >
                <span>https://svs.gsfc.nasa.gov/4851/</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Currently Loaded 80m Terrain Passport */}
      <div className="border border-[#8C8A86]/25 bg-[#05070D] p-6">
        <h2 className="text-base font-semibold text-[#E8EEF5] mb-4">
          ჩატვირთული 80 მ რელიეფის პასპორტი (terrain.json)
        </h2>

        {terrain && stats ? (
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 text-sm">
            <div>
              <dt className="text-xs text-[#8C8A86]">წყარო</dt>
              <dd className="text-[#E8EEF5] mt-0.5">{terrain.source}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#8C8A86]">პროდუქტი</dt>
              <dd className="text-[#E8EEF5] mt-0.5">{terrain.product}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#8C8A86]">ბადის ზომა და გარჩევადობა</dt>
              <dd className="text-[#E8EEF5] mt-0.5">
                <span className="font-mono tabular-nums">
                  {terrain.size} × {terrain.size}
                </span>{' '}
                ·{' '}
                <span className="font-mono tabular-nums">
                  {formatElevationValue(terrain.cellMeters, units, 0)}
                </span>{' '}
                {elevUnit}/უჯრა (
                <span className="font-mono tabular-nums">
                  {formatDistanceValue(stats.widthKm, units, 2)} ×{' '}
                  {formatDistanceValue(stats.widthKm, units, 2)}
                </span>{' '}
                {distUnit})
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#8C8A86]">სიმაღლის დიაპაზონი</dt>
              <dd className="text-[#E8EEF5] mt-0.5">
                <span className="font-mono tabular-nums">
                  {formatElevationValue(stats.minHeight, units, 1)}
                </span>{' '}
                {elevUnit} —{' '}
                <span className="font-mono tabular-nums">
                  {formatElevationValue(stats.maxHeight, units, 1)}
                </span>{' '}
                {elevUnit} (საშ.{' '}
                <span className="font-mono tabular-nums">
                  {formatElevationValue(stats.meanHeight, units, 1)}
                </span>{' '}
                {elevUnit})
              </dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-[#8C8A86]">
            ფაილი <span className="font-mono text-[#E8EEF5]">public/data/terrain.json</span>{' '}
            ატვირთული არ არის — Site01-ში გამოიყენება 5 მ LOLA DEM (<span className="font-mono text-[#E8EEF5]">site_heights.png</span>),
            ხოლო გლობალურად ჩაშენებული 16-ბიტიანი <span className="font-mono text-[#E8EEF5]">moon_heights.png</span>.
          </p>
        )}
      </div>

      {/* Real vs Illustrative + Resolution & Simulation Assumptions */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="border border-[#8C8A86]/25 bg-[#05070D] p-6 space-y-3">
          <h2 className="text-base font-semibold text-[#E8EEF5]">
            რა არის რეალური და რა — საილუსტრაციო
          </h2>
          <ul className="space-y-2.5 text-sm text-[#E8EEF5]/90 leading-relaxed">
            <li>
              <span className="font-medium text-[#5FD0C5]">რეალურია:</span>{' '}
              Site01 5 მ DEM (<span className="font-mono">site_heights.png</span>) და დახრილობა (<span className="font-mono">site_slope.png</span>), გლობალური LOLA 16-ბიტი (<span className="font-mono">moon_heights.png</span>), 80 მ <span className="font-mono">terrain.json</span>, ინკლინომეტრი, ფერდობის შეჯახებები, A* ოპტიმალური მარშრუტი, J2000 ვარსკვლავების რუკა და მზის/დედამიწის/პლანეტების გეომეტრიული მიმართულებები და ფაზები.
            </li>
            <li>
              <span className="font-medium text-[#F2A541]">საილუსტრაციო და სტატისტიკურია:</span>{' '}
              ქვების ველი გენერირდება <strong>სტატისტიკური ზომა-სიხშირის მოდელით</strong> (ხარისხობრივი განაწილება α=2.15, კრატერის კიდეებზე და ციცაბო ფერდობებზე მაღალი სიმჭიდროვით) — <strong>ქვები არ წარმოადგენს რეალურ LRO პოზიციებს</strong>. ასევე საილუსტრაციოა PBR რეგოლითის ფაქტურა, მიკრო-კრატერები, ბორბლის კვალი, მტვერი და დედამიწის პროცედურული ზედაპირი («ილუსტრაციული ტექსტურა»).
            </li>
            <li>
              <span className="font-medium text-[#F2A541]">მზის შუქი და ვარსკვლავების ხილვადობა:</span>{' '}
              <strong>რეალურ კამერას მზის შუქზე ვარსკვლავები არ გამოუჩნდებოდა</strong> მთვარის კაშკაშა ზედაპირის ფონზე მაღალი კონტრასტის გამო — ზედაპირზე ვარსკვლავებისა და ირმის ნახტომის ხილვადობა მხატვრული ექსპოზიციის არჩევანია ასტრონომიული ორიენტაციის საჩვენებლად.
            </li>
            <li>
              <span className="font-medium text-[#F2A541]">როვერის კამერის ფოტოები (სიმულაცია):</span>{' '}
              ანძის კამერით გადაღებული კადრები (<span className="font-mono">1920×1080</span> დესკტოპზე / <span className="font-mono">1280×720</span> მობილურზე) არის ოფლაინ WebGL რენდერი და <strong>არ წარმოადგენს ნამდვილ მთვარის ფოტოს</strong> («სიმულაცია: 3D სცენის კადრი, არა ნამდვილი ფოტო»). ყველა ფოტო, Sidecar JSON, <span className="font-mono">track.csv</span> და ZIP არქივი ინახება მხოლოდ თქვენს ბრაუზერში (IndexedDB) და არსად არ იტვირთება.
            </li>
            <li>
              <span className="font-medium text-[#E8EEF5]">თავისუფალი ტარება 3D გლობუსზე:</span>{' '}
              ორბიტულ რეჟიმში ზედაპირი გლობალური მასშტაბისაა, ამიტომ დაბრკოლებებისა და ფერდობების შეჯახებები ითვლება მხოლოდ 3D ზედაპირზე დაშვების შემდეგ.
            </li>
          </ul>
        </div>

        <div className="border border-[#8C8A86]/25 bg-[#05070D] p-6 space-y-3">
          <h2 className="text-base font-semibold text-[#E8EEF5]">
            მათემატიკური მოდელი და სენსორული აგენტი
          </h2>
          <ul className="space-y-2.5 text-sm text-[#E8EEF5]/90 leading-relaxed">
            <li>
              <span className="font-medium text-[#E8EEF5]">ქვების ფიზიკა და შეჯახება:</span>{' '}
              ბორბლის ნახევარ დიამეტრზე მაღალი ქვები (<span className="font-mono text-[#E5533D]">&gt; 0.36 მ</span>) ბლოკავს როვერს, ხოლო მცირე ქვები (<span className="font-mono">≤ 0.36 მ</span>) არხევს კორპუსსა და როკერ-ბოგი საკიდარს.
            </li>
            <li>
              <span className="font-medium text-[#E8EEF5]">15 მ სენსორი და რეაქტიული აგენტი:</span>{' '}
              წინა 15 მ ლაზარული კონუსი აფიქსირებს ქვებსა და ციცაბო ფერდობებს. აგენტი მიჰყვება გლობალურ A* მარშრუტს რეალურ რელიეფზე და ლოკალურად უვლის ქვებს გვერდს — გლობალური მანძილი და ლოკალური შემოვლები ცალ-ცალკე ითვლება.
            </li>
            <li>
              <span className="font-medium text-[#E8EEF5]">დახრილობის ზღვრები:</span>{' '}
              ნაგულისხმევი <span className="font-mono">15°</span> გაფრთხილების და <span className="font-mono">25°</span> აკრძალული ფერდობის ზღვრები <span className="text-[#F2A541]">სიმულაციის დაშვებაა</span>.
            </li>
          </ul>
        </div>
      </div>

      {/* Explicit Resolution Limits Box */}
      <div className="border border-[#E5533D]/40 bg-[#05070D] p-6 space-y-3">
        <h2 className="text-base font-semibold text-[#E8EEF5]">
          გარჩევადობის შეზღუდვები (5 მ / 80 მ / 3.8 კმ)
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm text-[#E8EEF5]/90 leading-relaxed">
          <div>
            <p className="font-medium text-[#E8EEF5] mb-1">
              5 მ Site01 (90% ინტერპოლირებული), 80 მ და ~3.8 კმ ბადეები
            </p>
            <p className="text-xs text-[#8C8A86] leading-relaxed">
              Site01-ის 5 მ რუკაში პიქსელების ~90% ინტერპოლირებულია LOLA ტრეკებს შორის (დახრილობის მედიანური ცდომილება ~1.5–2.5°). გლობალურ 3.8 კმ ბადეზე კი საშუალო დახრილობა მკვეთრად დაბალია რეალურ კლდეებთან შედარებით.
            </p>
          </div>
          <div>
            <p className="font-medium text-[#E8EEF5] mb-1">
              დეციმეტრული დაბრკოლებები და გარემო
            </p>
            <p className="text-xs text-[#8C8A86] leading-relaxed">
              სტატისტიკური ქვები ასახავს ზოგად ალბათურ სიმჭიდროვეს და არა კონკრეტულ ლოდებს ადგილზე. სიმულაციაში არ ითვლება გრუნტის მოცურება, ტემპერატურა და რადიოხილვადობა.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
