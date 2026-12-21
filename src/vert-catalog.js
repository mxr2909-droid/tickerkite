// VERT: the industry verticals and the public FRED series that describe demand, activity, prices and labor for each.
// An entry: { id (FRED), name, transform: "level" | "yoy" | "3m sum yoy" | "3m avg", direction: +1 higher is better for
// the industry / -1 lower is better (a cost), unit (of the value after the transform), why (one sentence), chg: "abs" to show
// the 1Y change in points instead of percent (rates, utilization, sentiment) }.
// "yoy" is the change against the same period a year earlier (12 months for monthly series, 52 weeks for weekly ones).
// "3m sum yoy" does the same on the trailing three months added up, which steadies lumpy order series.
const Y = "% y/y";
const s = (id, name, transform, direction, unit, why, extra = {}) => ({ id, name, transform, direction, unit, why, ...extra });

const VERTICALS = [
  { id: "mach", name: "Machining & metal fabrication", blurb: "Job shops, fabricators and the aerospace, defense and equipment makers they supply.", series: [
    s("IPG332S", "Fabricated metal output", "yoy", 1, Y, "Factory output of fabricated metal products is the volume the machine and fab shops are actually producing."),
    s("CAPUTLG332S", "Fabricated metal capacity use", "level", 1, "%", "When fabricators run near capacity they have pricing power and place capital orders.", { chg: "abs" }),
    s("A32SNO", "New orders, fabricated metal", "3m sum yoy", 1, Y, "New orders lead shipments by a few weeks and show what customers are committing to now."),
    s("NEWORDER", "New orders, equipment ex aircraft", "3m sum yoy", 1, Y, "Orders for business equipment such as machinery, computers and electrical gear are a core source of job-shop work."),
    s("ADEFNO", "New orders, defense capital goods", "3m sum yoy", 1, Y, "Defense hardware orders feed the precision machining supply chain."),
    s("ANAPNO", "New orders, civil aircraft and parts", "3m sum yoy", 1, Y, "Commercial aircraft and parts orders drive aerospace machining demand."),
    s("WPU107", "Prices, fabricated structural metal", "yoy", 1, Y, "Rising output prices mean fabricators can pass costs on and earn more per job."),
    s("CES3100000008", "Hourly wages, durable goods factories", "yoy", -1, Y, "Wage growth is the biggest cost for a labor-heavy shop.")
  ] },
  { id: "cons", name: "Construction & MEP", blurb: "Building contractors, mechanical, electrical and plumbing trades and the engineers who design for them.", series: [
    s("TLNRESCONS", "Nonresidential construction spending", "yoy", 1, Y, "Total spending on commercial, industrial and institutional buildings is the demand pool for the trades."),
    s("PRMFGCONS", "Factory construction spending", "yoy", 1, Y, "New plants need heavy electrical, piping and ventilation work."),
    s("PRCOMCONS", "Commercial construction spending", "yoy", 1, Y, "Offices, warehouses, stores and hotels are the bread and butter of commercial contractors."),
    s("PRPWRCONS", "Power construction spending", "yoy", 1, Y, "Private power builds, which include the grid and generation tied to data centers, are a fast-growing source of electrical work."),
    s("CES2023800001", "Specialty trade contractor jobs", "yoy", 1, Y, "Employment at electrical, plumbing and HVAC contractors rises when backlogs are healthy."),
    s("CES6054130001", "Architecture and engineering jobs", "yoy", 1, Y, "Design firms hire ahead of construction starts."),
    s("PCU541330541330", "Prices, engineering services", "yoy", 1, Y, "Engineering fee inflation shows how tight design capacity is."),
    s("CES2000000008", "Hourly wages, construction", "yoy", -1, Y, "Labor is the largest cost on a job.")
  ] },
  { id: "evnt", name: "Events & hospitality", blurb: "Venues, hotels, caterers and the people who run live events.", series: [
    s("RSFSDP", "Restaurant and bar sales", "yoy", 1, Y, "Money spent eating and drinking out is the best monthly read on discretionary spending.", { }),
    s("USLAH", "Leisure and hospitality jobs", "yoy", 1, Y, "Staffing follows bookings."),
    s("CES7071000001", "Arts, entertainment and recreation jobs", "yoy", 1, Y, "Venues and attractions add staff when attendance is rising."),
    s("CES7072100001", "Hotel and accommodation jobs", "yoy", 1, Y, "Hotels staff to occupancy."),
    s("CUSR0000SS62031", "Prices, movie, theater and concert tickets", "yoy", 1, Y, "Ticket prices rise when demand outruns capacity."),
    s("CUSR0000SEHB", "Prices, hotel rooms", "yoy", 1, Y, "Room rates are a quick read on occupancy and pricing power."),
    s("CUSR0000SETG01", "Prices, airline fares", "yoy", 1, Y, "Fares reflect travel demand for conferences and trips."),
    s("CES7000000008", "Hourly wages, leisure and hospitality", "yoy", -1, Y, "Wages are the main cost of running events.")
  ] },
  { id: "frgt", name: "Freight & logistics", blurb: "Trucking, rail, brokers and warehousing.", series: [
    s("TRUCKD11", "Truck tonnage", "yoy", 1, Y, "Tons hauled by for-hire carriers, the volume that fills trucks."),
    s("TSIFRGHT", "Freight services index", "yoy", 1, Y, "A government composite of trucking, rail, air, water and pipeline freight."),
    s("RAILFRTCARLOADSD11", "Rail carloads", "yoy", 1, Y, "Carloads track bulk and industrial shipping."),
    s("RAILFRTINTERMODALD11", "Rail intermodal", "yoy", 1, Y, "Containers and trailers on rail follow retail and import demand."),
    s("FRGSHPUSM649NCIS", "Cass freight shipments", "yoy", 1, Y, "Shipments billed by large shippers, a private check on volumes."),
    s("CES4348400001", "Trucking jobs", "yoy", 1, Y, "Carriers hire when freight is tight."),
    s("PCU484121484121", "Prices, long-haul truckload", "yoy", 1, Y, "Truckload rates show whether capacity is tight or loose."),
    s("GASDESW", "Diesel price per gallon", "level", -1, "$/gal", "Fuel is the second largest cost for a carrier.", { chg: "abs" })
  ] },
  { id: "hous", name: "Housing & residential", blurb: "Homebuilders, remodelers and suppliers tied to home sales.", series: [
    s("HOUST", "Housing starts", "level", 1, "k units/yr", "New homes broken ground, the volume that builders and trades work on."),
    s("PERMIT", "Building permits", "level", 1, "k units/yr", "Permits come before starts and show builders' confidence."),
    s("HSN1F", "New home sales", "level", 1, "k units/yr", "Sales of new homes drive builders' revenue."),
    s("MSACSR", "Months of new homes for sale", "level", -1, "months", "A long supply of unsold new homes means builders must discount or slow down.", { chg: "abs" }),
    s("MORTGAGE30US", "30-year mortgage rate", "level", -1, "%", "Lower rates widen the pool of buyers.", { chg: "abs" }),
    s("TLRESCONS", "Residential construction spending", "yoy", 1, Y, "Dollars flowing into building and improving homes."),
    s("CSUSHPINSA", "Home prices (Case-Shiller)", "yoy", 1, Y, "Rising prices lift owners' equity and spending on remodels.")
  ] },
  { id: "hlth", name: "Healthcare services", blurb: "Hospitals, physician practices and nursing facilities.", series: [
    s("CES6562000101", "Health care jobs", "yoy", 1, Y, "Hiring across the sector follows patient demand."),
    s("CES6562200001", "Hospital jobs", "yoy", 1, Y, "Hospital staffing, a proxy for admissions and procedures."),
    s("CES6562310001", "Nursing facility jobs", "yoy", 1, Y, "Skilled nursing staffing reflects occupancy and the labor shortage."),
    s("PCU622110622110", "Prices, hospitals", "yoy", 1, Y, "What hospitals are paid, as measured by producer prices."),
    s("PCU621111621111", "Prices, physician offices", "yoy", 1, Y, "What doctors' practices are paid."),
    s("PCU623110623110", "Prices, nursing care", "yoy", 1, Y, "What nursing homes are paid."),
    s("CUSR0000SAM2", "Medical care services CPI", "yoy", 1, Y, "What patients and insurers pay for care."),
    s("DHLCRC1Q027SBEA", "Health care spending (PCE)", "yoy", 1, Y, "Total national spending on health care services, quarterly.")
  ] },
  { id: "rest", name: "Restaurants & retail", blurb: "Consumer-facing businesses that depend on household spending.", series: [
    s("RSFSXMV", "Retail sales ex autos", "yoy", 1, Y, "Store and restaurant sales without car dealers, a clean read on everyday spending."),
    s("RSFSDP", "Restaurant and bar sales", "yoy", 1, Y, "Sales at food service and drinking places."),
    s("USTRADE", "Retail jobs", "yoy", 1, Y, "Retailers hire when sales hold up."),
    s("CES7072200001", "Restaurant jobs", "yoy", 1, Y, "Restaurants staff to traffic."),
    s("UMCSENT", "Consumer sentiment", "level", 1, "index", "How households feel about their finances, a lead on discretionary spending.", { chg: "abs" }),
    s("DRCCLACBS", "Credit card delinquency rate", "level", -1, "%", "Late card payments squeeze the household budget and spending.", { chg: "abs" }),
    s("CUSR0000SEFV", "Prices, food away from home", "yoy", 1, Y, "Menu price inflation, pricing power against rising food and labor costs."),
    s("CES4200000008", "Hourly wages, retail", "yoy", -1, Y, "Wages are a retailer's largest controllable cost.")
  ] },
  { id: "enrg", name: "Energy & oilfield", blurb: "Producers and the service companies that drill and maintain wells.", series: [
    s("IPG211S", "Oil and gas output", "yoy", 1, Y, "Industrial production of oil and gas extraction, a volume check on drilling activity."),
    s("CAPUTLG211S", "Oil and gas capacity use", "level", 1, "%", "High utilization pulls demand for oilfield services.", { chg: "abs" }),
    s("CES1021100001", "Oil and gas extraction jobs", "yoy", 1, Y, "Producer hiring follows drilling plans."),
    s("CES1021300001", "Oilfield support jobs", "yoy", 1, Y, "Employment at drilling and well-service contractors."),
    s("USMINE", "Mining and logging jobs", "yoy", 1, Y, "The wider resource-sector payroll."),
    s("MCOILWTICO", "WTI crude price", "level", 1, "$/bbl", "Crude prices set producers' budgets for drilling.", { chg: "pct" }),
    s("MHHNGSP", "Henry Hub gas price", "level", 1, "$/MMBtu", "Gas prices drive gas-directed drilling and pipeline work.", { chg: "pct" })
  ] }
];

const ids = () => [...new Set(VERTICALS.flatMap((v) => v.series.map((x) => x.id)))];
module.exports = { VERTICALS, ids };
