"""Run the selected task with UTF-8 enabled from the distribution environment."""
import sys,runpy
from pathlib import Path
commands={"doctor":"doctor.py","project":"project_tool.py","relay":"relay.py","ocr":"local_pdf_review.py"}
name=sys.argv.pop(1) if len(sys.argv)>1 else "doctor"
if name not in commands:sys.exit("doctor | project | relay | ocr")
runpy.run_path(str(Path(__file__).with_name(commands[name])),run_name="__main__")
