import sys

if "--console" in sys.argv:
    from .console import main
else:
    from .server import main

main()
