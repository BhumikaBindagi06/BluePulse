# EPANET model files

Place adopted or calibrated EPANET `.inp` models here only when their provenance
and calibration status are documented. The default development network is
defined in `../config/default_network.json` and is built in memory; no
real-world coordinates or calibrated model are included. WNTR's default
`[0, 0]` node positions are placeholders, not coordinates. The module exporter
omits coordinate sections; keep source `.inp` files separately when their map
coordinates need to be retained.

`water_distribution_module.network.load_inp()` accepts an external `.inp`
path. `write_inp()` can export the configured WNTR model for another module to
load. Generated exports are not checked in by default.
