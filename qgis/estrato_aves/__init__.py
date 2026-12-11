def classFactory(iface):
    from .plugin import EstratoAvesPlugin

    return EstratoAvesPlugin(iface)
