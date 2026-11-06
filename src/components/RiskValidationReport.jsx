
import { useMemo } from "react";
import { runRiskValidation } from "../utils/riskvalidation";

function RiskValidationReport() {
  const report = useMemo(() => runRiskValidation(), []);

  const scenarioNames = [
    "Normal",
    "Warm",
    "High Humidity Deviation",
    "Adverse",
  ];

  return (
    <section className="validation-report">
      {/* HEADER */}
      <div className="validation-header">
        <div>
          <p className="validation-eyebrow">MODEL TESTING</p>
          <h2>Risk Validation Report</h2>
          <p className="validation-subtitle">
            Software consistency testing across six produce types
            and four simulated storage conditions.
          </p>
        </div>

        <span
          className={`validation-status ${
            report.overallPass ? "validation-pass" : "validation-fail"
          }`}
        >
          {report.overallPass ? "All checks passed" : "Checks need review"}
        </span>
      </div>

      {/* SUMMARY */}
      <div className="validation-summary">
        <div className="validation-stat">
          <span>Total test cases</span>
          <strong>{report.totalCases}</strong>
        </div>

        <div className="validation-stat">
          <span>Produce types passed</span>
          <strong>
            {report.passedProduceTypes}/{report.totalProduceTypes}
          </strong>
        </div>

        <div className="validation-stat">
          <span>Software checks</span>
          <strong>
            {report.checks.filter((item) => item.passed).length}/
            {report.checks.length}
          </strong>
        </div>
      </div>

      {/* PRODUCE-WISE VALIDATION */}
      <div className="validation-section">
        <h3>Produce-wise validation</h3>

        <div className="validation-table-wrap">
          <table className="validation-table">
            <thead>
              <tr>
                <th>Produce</th>
                <th>Normal</th>
                <th>Warm</th>
                <th>Humidity</th>
                <th>Adverse</th>
                <th>Result</th>
              </tr>
            </thead>

            <tbody>
              {report.produceResults.map((item) => (
                <tr key={item.produce}>
                  <td>{item.produceName}</td>

                  <td>{item.normalRisk}</td>
                  <td>{item.warmRisk}</td>
                  <td>{item.humidityRisk}</td>
                  <td>{item.adverseRisk}</td>

                  <td>
                    <span
                      className={
                        item.passed
                          ? "validation-pass"
                          : "validation-fail"
                      }
                    >
                      {item.passed ? "PASS" : "FAIL"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* RISK SCORE COMPARISON */}
      <div className="validation-section">
        <h3>Risk score comparison</h3>

        <p className="validation-description">
          Comparison of risk scores across simulated storage conditions.
        </p>

        {report.produceResults.map((group) => (
          <div
            className="validation-chart-row"
            key={group.produce}
          >
            <strong>{group.produceName}</strong>

            <div className="validation-bars">
              {scenarioNames.map((scenario) => {
                const result = report.results.find(
                  (item) =>
                    item.produce === group.produce &&
                    item.scenario === scenario
                );

                return (
                  <div
                    className="validation-bar-line"
                    key={`${group.produce}-${scenario}`}
                  >
                    <span>{scenario}</span>

                    <div className="validation-bar-track">
                      <div
                        className="validation-bar-fill"
                        style={{
                          width: `${result?.riskScore ?? 0}%`,
                        }}
                      />
                    </div>

                    <b>{result?.riskScore ?? 0}</b>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* SOFTWARE CHECKS */}
      <div className="validation-section">
        <h3>Software validation checks</h3>

        <div className="validation-table-wrap">
          <table className="validation-table">
            <thead>
              <tr>
                <th>Validation check</th>
                <th>Result</th>
              </tr>
            </thead>

            <tbody>
              {report.checks.map((item) => (
                <tr key={item.name}>
                  <td>{item.name}</td>
                  <td>
                    <span
                      className={
                        item.passed
                          ? "validation-pass"
                          : "validation-fail"
                      }
                    >
                      {item.passed ? "PASS" : "FAIL"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ALL TEST RESULTS */}
      <div className="validation-section">
        <h3>All test results</h3>

        <div className="validation-table-wrap">
          <table className="validation-table">
            <thead>
              <tr>
                <th>Produce</th>
                <th>Scenario</th>
                <th>Risk score</th>
                <th>Freshness index</th>
                <th>Status</th>
              </tr>
            </thead>

            <tbody>
              {report.results.map((item) => (
                <tr
                  key={`${item.produce}-${item.scenario}`}
                >
                  <td>{item.produceName}</td>
                  <td>{item.scenario}</td>
                  <td>{item.riskScore}</td>
                  <td>{item.freshnessIndex}</td>
                  <td>{item.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* RESEARCH DISCLAIMER */}
      <p className="validation-disclaimer">
        Research note: These results test the consistency of the
        programmed risk rules using simulated inputs. They do not
        establish scientifically validated spoilage detection or
        remaining shelf life. Real produce observations are required
        for calibration.
      </p>
    </section>
  );
}

export default RiskValidationReport;
