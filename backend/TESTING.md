# Verification checklist
From the project root in the activated virtual environment run python -m unittest discover -s tests -v and npm --prefix web run build. Start the app as in README.md.
- Initial access 18/18, no proposed shuttle. Bridge only 12/18, B–D restores 18/18. Fleet zero restores nothing. All events with two buses yield 15/18. Reset returns 18/18.
- Check the table and red/blue lines against docs/demo-preview.png. Check the flood polygon and remove individual edits. Test unsupported WebGPU with the table usable.
- After installation disconnect internet and reload localhost in a fresh tab. Confirm local archives respond 206. Check for missing assets, stale results or failed requests. Test the Windows launcher on the actual laptop.
- For M1 onward test a second dataset, wrong timezone, missing required files, orphan IDs, one-way roads, overlapping closures, a closed boarding point with permitted through-service, overnight departures, missing return, exhausted bus capacity and inaccessible boarding.
- Run the worked examples in plan sections 8, 10 and 13. Test conflicting edits, job interruption, save/reopen, identical report and map totals, stress isolation and a no-benefit recovery case.
- Record dataset version, machine, browser, run command, timings and observed failures in PROGRESS.md. Targets are 3 seconds per edit and 10 seconds per shortlist, not measured promises.
